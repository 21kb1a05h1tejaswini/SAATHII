"""Media toolbox used by the backend.

Node starts this script once per job, sends one JSON object on stdin and reads one JSON object from stdout:
    {"cmd": "image", "input": "a.jpg", "output": "b.png", "ops": [{"op": "grayscale"}]}
 -> {"ok": true, ...}  or  {"ok": false, "error": "message for the user"}
"""
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_SIDE = 6000  # keeps memory use sane
FFMPEG_TIMEOUT = 8 * 60  # seconds


class ToolError(Exception):
    """An error whose message is safe and useful to show to the user."""


# ====================================================================== images
def load_image(path):
    from PIL import Image, ImageOps

    try:
        img = ImageOps.exif_transpose(Image.open(path))  # phone photos are often stored rotated
    except Exception:
        raise ToolError("That image couldn't be opened.")
    if max(img.size) > MAX_SIDE:
        img.thumbnail((MAX_SIDE, MAX_SIDE))
    return img.convert("RGBA") if img.mode in ("RGBA", "LA", "P") else img.convert("RGB")


def on_rgb(img, fn):
    """Apply fn to the colours only and keep any transparency."""
    if img.mode != "RGBA":
        return fn(img)
    alpha = img.getchannel("A")
    out = fn(img.convert("RGB")).convert("RGB")
    out.putalpha(alpha)
    return out


def parse_color(value, default="white"):
    from PIL import ImageColor

    name = str(value or default).strip().lower()
    for candidate in (name, name.replace(" ", "")):
        try:
            return ImageColor.getrgb(candidate)[:3]
        except ValueError:
            pass
    raise ToolError(f"I don't know the colour '{value}'. Use a common name or a code like #1e90ff.")


def subject_mask(img):
    """Mask of the main subject (255 = subject), from the U2-Net 'silueta' model."""
    import numpy as np
    import onnxruntime as ort
    from PIL import Image

    model = os.path.join(HERE, "models", "silueta.onnx")
    if not os.path.exists(model):
        raise ToolError("The background-removal model is missing. Run `npm run setup` in the backend folder.")
    session = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    rgb = img.convert("RGB").resize((320, 320), Image.LANCZOS)
    x = np.asarray(rgb, dtype=np.float32)
    x = (x / max(x.max(), 1e-6) - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    x = x.transpose(2, 0, 1)[None].astype(np.float32)
    y = session.run(None, {session.get_inputs()[0].name: x})[0][0, 0]
    y = (y - y.min()) / max(float(y.max() - y.min()), 1e-6)
    return Image.fromarray((y * 255).astype("uint8")).resize(img.size, Image.LANCZOS)


def find_faces(img):
    """List of (x, y, w, h) boxes, largest first."""
    import cv2
    import numpy as np

    bgr = cv2.cvtColor(np.asarray(img.convert("RGB")), cv2.COLOR_RGB2BGR)
    scale = min(1.0, 1000 / max(bgr.shape[:2]))
    small = cv2.resize(bgr, None, fx=scale, fy=scale) if scale < 1 else bgr
    h, w = small.shape[:2]
    detector = cv2.FaceDetectorYN.create(os.path.join(HERE, "models", "yunet.onnx"), "", (w, h), 0.7)
    _, faces = detector.detect(small)
    boxes = [tuple(float(v) / scale for v in f[:4]) for f in (faces if faces is not None else [])]
    return sorted(boxes, key=lambda b: -b[2] * b[3])


def crop_ratio(img, ratio):
    w, h = img.size
    if w / h > ratio:
        nw = round(h * ratio)
        x = (w - nw) // 2
        return img.crop((x, 0, x + nw, h))
    nh = round(w / ratio)
    y = (h - nh) // 2
    return img.crop((0, y, w, y + nh))


def get_font(size):
    from PIL import ImageFont

    for name in ("C:/Windows/Fonts/Nirmala.ttc", "C:/Windows/Fonts/segoeuib.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def draw_joined_text(img, text, size, position, fill, outline, stroke):
    import shutil
    import tempfile
    from PIL import Image

    def ass_color(rgb):
        return "&H00" + bytes(reversed(rgb)).hex().upper()

    folder = tempfile.mkdtemp()
    home = os.getcwd()
    align = {"top": 8, "center": 5}.get(position, 2)
    line = re.sub(r"[{}\\]", "", text).replace("\r", "").replace("\n", "\\N")
    try:
        os.chdir(folder)  # plain file names need no escaping in the filter
        img.convert("RGB").save("in.png")
        with open("text.ass", "w", encoding="utf-8") as f:
            f.write(f"""[Script Info]
ScriptType: v4.00+
PlayResX: {img.width}
PlayResY: {img.height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Default,Nirmala UI,{round(size * 1.33)},{ass_color(fill)},{ass_color(outline)},-1,1,{stroke},0,{align},{img.width // 40},{img.width // 40},{img.height // 25}

[Events]
Format: Layer, Start, End, Style, Text
Dialogue: 0,0:00:00.00,0:01:00.00,Default,{line}
""")
        code, err = ffmpeg(["-i", "in.png", "-vf", "format=gbrp,subtitles=text.ass", "-frames:v", "1", "out.png"])
        if code != 0:
            sys.stderr.write(err[-1000:])
            raise ToolError("The text couldn't be written on the image.")
        with Image.open("out.png") as out:
            return out.convert("RGB")
    finally:
        os.chdir(home)
        shutil.rmtree(folder, ignore_errors=True)


def apply_op(img, op):
    import cv2
    import numpy as np
    from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

    name = op.get("op")

    def num(key, default, lo, hi):
        try:
            return max(lo, min(hi, float(op.get(key) if op.get(key) is not None else default)))
        except (TypeError, ValueError):
            return default

    def with_cv(fn):
        return on_rgb(img, lambda im: Image.fromarray(fn(np.asarray(im))))

    # --- background
    if name == "remove_background":
        out = img.convert("RGBA")
        out.putalpha(subject_mask(img))
        return out
    if name == "background_color":
        bg = Image.new("RGB", img.size, parse_color(op.get("color")))
        mask = img.getchannel("A") if img.mode == "RGBA" and img.getchannel("A").getextrema()[0] < 250 else subject_mask(img)
        bg.paste(img.convert("RGB"), mask=mask)
        return bg
    if name == "background_image":
        if not op.get("background_path"):
            raise ToolError("Attach a second photo to use as the background.")
        bg = ImageOps.fit(load_image(op["background_path"]).convert("RGB"), img.size)
        bg.paste(img.convert("RGB"), mask=subject_mask(img))
        return bg
    if name == "blur_background":
        radius = num("amount", 50, 1, 100) / 100 * max(img.size) / 40
        bg = img.convert("RGB").filter(ImageFilter.GaussianBlur(radius))
        bg.paste(img.convert("RGB"), mask=subject_mask(img))
        return bg

    # --- people
    if name == "blur_faces":
        faces = find_faces(img)
        if not faces:
            raise ToolError("I couldn't find a face in this photo.")
        out = img.copy()
        for x, y, w, h in faces:
            box = (max(0, int(x - w * 0.15)), max(0, int(y - h * 0.15)),
                   min(img.width, int(x + w * 1.15)), min(img.height, int(y + h * 1.15)))
            region = out.crop(box)
            oval = Image.new("L", region.size, 0)
            ImageDraw.Draw(oval).ellipse((w * 0.05, h * 0.05, region.width - w * 0.05, region.height - h * 0.05), fill=255)
            oval = oval.filter(ImageFilter.GaussianBlur(w / 30))
            out.paste(region.filter(ImageFilter.GaussianBlur(max(8, w / 5))), box[:2], oval)
        return out
    if name == "passport_photo":
        faces = find_faces(img)
        if not faces:
            raise ToolError("I need a clear, front-facing photo with a visible face to make a passport photo.")
        bg = Image.new("RGB", img.size, parse_color(op.get("color")))
        bg.paste(img.convert("RGB"), mask=subject_mask(img))
        x, y, w, h = faces[0]
        ch = h * 2.15  # the detected face is a bit under half of the photo's height
        cw = ch * 35 / 45
        cx, top = x + w / 2, y - h * 0.55
        out = Image.new("RGB", (round(cw), round(ch)), parse_color(op.get("color")))
        out.paste(bg, (round(cw / 2 - cx), round(-top)))
        return out.resize((826, 1062), Image.LANCZOS)  # 35 x 45 mm at 600 dpi

    # --- looks
    if name == "grayscale":
        return on_rgb(img, lambda im: ImageOps.grayscale(im).convert("RGB"))
    if name == "sepia":
        m = np.array([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]])
        return with_cv(lambda a: np.clip(a @ m.T, 0, 255).astype("uint8"))
    if name == "invert":
        return on_rgb(img, ImageOps.invert)
    if name == "sketch":
        def sketch(a):
            gray = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY)
            sigma = max(a.shape[:2]) / 90
            blur = cv2.GaussianBlur(255 - gray, (0, 0), sigma)
            line = cv2.divide(gray, 255 - blur, scale=256)
            return cv2.cvtColor(line, cv2.COLOR_GRAY2RGB)
        return with_cv(sketch)
    if name == "cartoon":
        def cartoon(a):
            smooth = a
            for _ in range(4):
                smooth = cv2.bilateralFilter(smooth, 9, 60, 60)
            gray = cv2.cvtColor(smooth, cv2.COLOR_RGB2GRAY)
            block = max(9, max(a.shape[:2]) // 90 | 1)
            edges = cv2.adaptiveThreshold(cv2.medianBlur(gray, 5), 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, block, 9)
            flat = (smooth // 24) * 24 + 12
            return cv2.bitwise_and(flat, flat, mask=edges)
        return with_cv(cartoon)
    if name == "auto_enhance":
        def enhance(a):
            lab = cv2.cvtColor(a, cv2.COLOR_RGB2LAB)
            light, *rest = cv2.split(lab)
            light = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8)).apply(light)
            return cv2.cvtColor(cv2.merge([light, *rest]), cv2.COLOR_LAB2RGB)
        out = with_cv(enhance)
        return on_rgb(out, lambda im: ImageEnhance.Sharpness(ImageEnhance.Color(im).enhance(1.12)).enhance(1.3))
    if name == "denoise":
        return with_cv(lambda a: cv2.fastNlMeansDenoisingColored(a, None, 6, 6, 7, 21))
    if name == "blur":
        return img.filter(ImageFilter.GaussianBlur(num("amount", 30, 1, 100) / 100 * max(img.size) / 30))
    if name == "sharpen":
        return on_rgb(img, lambda im: im.filter(ImageFilter.UnsharpMask(2, int(num("amount", 50, 1, 100) * 3), 2)))
    if name in ("brightness", "contrast", "saturation"):
        factor = 1 + num("amount", 25, -100, 100) / 100
        kind = {"brightness": ImageEnhance.Brightness, "contrast": ImageEnhance.Contrast, "saturation": ImageEnhance.Color}[name]
        return on_rgb(img, lambda im: kind(im).enhance(factor))
    if name == "warmth":
        k = num("amount", 25, -100, 100) / 100 * 0.35
        return with_cv(lambda a: np.clip(a * np.array([1 + k, 1, 1 - k]), 0, 255).astype("uint8"))

    # --- shape
    if name == "rotate":
        fill = (0, 0, 0, 0) if img.mode == "RGBA" else (255, 255, 255)
        return img.rotate(-num("degrees", 90, -360, 360), expand=True, fillcolor=fill, resample=Image.BICUBIC)
    if name == "flip":
        return ImageOps.flip(img) if op.get("direction") == "vertical" else ImageOps.mirror(img)
    if name == "crop":
        m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*", str(op.get("ratio") or "1:1"))
        if not m or float(m[2]) == 0 or float(m[1]) == 0:
            raise ToolError("Give the crop shape as a ratio, like 1:1, 4:5 or 16:9.")
        return crop_ratio(img, float(m[1]) / float(m[2]))
    if name == "circle_crop":
        out = crop_ratio(img, 1).convert("RGBA")
        mask = Image.new("L", (out.width * 2, out.height * 2), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, mask.width - 1, mask.height - 1), fill=255)
        out.putalpha(mask.resize(out.size, Image.LANCZOS))
        return out
    if name == "resize":
        w, h = op.get("width"), op.get("height")
        if not w and not h:
            raise ToolError("Tell me the width or height you want in pixels.")
        w = num("width", 0, 1, MAX_SIDE) if w else img.width * num("height", 0, 1, MAX_SIDE) / img.height
        h = num("height", 0, 1, MAX_SIDE) if op.get("height") else img.height * w / img.width
        return img.resize((max(1, round(w)), max(1, round(h))), Image.LANCZOS)
    if name == "upscale":
        f = min(num("factor", 2, 1, 4), MAX_SIDE / max(img.size))
        out = img.resize((round(img.width * f), round(img.height * f)), Image.LANCZOS)
        return out.filter(ImageFilter.UnsharpMask(1.5, 60, 2))
    if name == "border":
        width = max(1, round(num("amount", 5, 1, 50) / 100 * min(img.size)))
        return ImageOps.expand(img.convert("RGB"), width, parse_color(op.get("color")))
    if name == "add_text":
        text = str(op.get("text") or "").strip()[:300]
        if not text:
            raise ToolError("Tell me what text to write on the image.")
        size = max(14, round(img.width * num("size", 7, 2, 30) / 100))
        draw = ImageDraw.Draw(img)
        font = get_font(size)
        while size > 14 and draw.multiline_textbbox((0, 0), text, font=font)[2] > img.width * 0.94:
            size = int(size * 0.92)
            font = get_font(size)
        stroke = max(1, size // 14)
        box = draw.multiline_textbbox((0, 0), text, font=font, stroke_width=stroke)
        tw, th = box[2] - box[0], box[3] - box[1]
        y = {"top": img.height * 0.04, "center": (img.height - th) / 2}.get(op.get("position"), img.height * 0.95 - th)
        fill = parse_color(op.get("color"))
        outline = (0, 0, 0) if sum(fill) > 380 else (255, 255, 255)
        if re.search(r"[\u0600-\u06ff\u0900-\u0dff]", text):  # scripts whose letters join: ffmpeg draws them correctly
            return draw_joined_text(img, text, size, op.get("position"), fill, outline, stroke)
        draw.multiline_text(((img.width - tw) / 2 - box[0], y - box[1]), text, font=font, fill=fill,
                            stroke_width=stroke, stroke_fill=outline, align="center")
        return img
    raise ToolError(f"Unknown image edit '{name}'.")


def cmd_image(job):
    img = load_image(job["input"])
    for op in job["ops"]:
        img = apply_op(img, op)
    ext = os.path.splitext(job["output"])[1].lower()
    transparent = img.mode == "RGBA" and img.getchannel("A").getextrema()[0] < 255
    if ext in (".jpg", ".jpeg"):
        from PIL import Image
        if transparent:
            flat = Image.new("RGB", img.size, (255, 255, 255))
            flat.paste(img, mask=img.getchannel("A"))
            img = flat
        img = img.convert("RGB")
        img.save(job["output"], quality=92, dpi=(600, 600))
        if job.get("max_kb"):  # "make it under 100 KB": lower the quality first, then the size
            limit = max(5, float(job["max_kb"])) * 1024
            quality = 90
            while os.path.getsize(job["output"]) > limit and (quality > 35 or max(img.size) > 64):
                if quality > 35:
                    quality -= 10
                else:
                    img = img.resize((max(1, int(img.width * 0.85)), max(1, int(img.height * 0.85))), Image.LANCZOS)
                    quality = 75
                img.save(job["output"], quality=quality, optimize=True)
    else:
        img.save(job["output"])
    return {"width": img.width, "height": img.height, "transparent": transparent}


def cmd_images_to_pdf(job):
    pages = []
    from PIL import Image
    for path in job["inputs"]:
        im = load_image(path)
        page = Image.new("RGB", im.size, (255, 255, 255))
        page.paste(im, mask=im.getchannel("A") if im.mode == "RGBA" else None)
        pages.append(page)
    pages[0].save(job["output"], save_all=True, append_images=pages[1:], resolution=150)
    return {"pages": len(pages)}


# ====================================================================== audio and video
def ffmpeg(args):
    import imageio_ffmpeg

    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-nostdin", "-y", "-protocol_whitelist", "file,pipe", *args]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=FFMPEG_TIMEOUT)
    except subprocess.TimeoutExpired:
        raise ToolError("That took too long. Try a shorter or smaller file.")
    return r.returncode, r.stderr


def probe(path):
    _, err = ffmpeg(["-i", path])
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", err)
    streams = [line for line in err.splitlines() if "Stream #" in line and "attached pic" not in line]
    return {
        "duration": int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]) if m else 0,
        "audio": any("Audio:" in s for s in streams),
        "video": any("Video:" in s for s in streams),
    }


H264 = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
EVEN = "scale=trunc(iw/2)*2:trunc(ih/2)*2"


def cmd_media(job):
    action, src, out = job["action"], job["input"], job["output"]
    info = probe(src)
    if not info["audio"] and not info["video"]:
        raise ToolError("That file has no audio or video I can read.")
    ext = os.path.splitext(out)[1].lower()
    audio_only = ext in (".mp3", ".wav", ".m4a", ".ogg", ".flac")
    acodec = {".mp3": ["-c:a", "libmp3lame", "-q:a", "2"], ".wav": ["-c:a", "pcm_s16le"], ".ogg": ["-c:a", "libvorbis"],
              ".flac": ["-c:a", "flac"]}.get(ext, ["-c:a", "aac", "-b:a", "160k"])
    encode = ["-vn", *acodec] if audio_only else [*H264, "-crf", "22", "-vf", EVEN, *acodec]

    if action in ("video_to_audio", "convert"):
        if audio_only and not info["audio"]:
            raise ToolError("This video has no sound, so there is no audio to take from it.")
        if not audio_only and not info["video"]:
            raise ToolError("This is an audio file. Ask me to turn the audio into a video instead.")
        args = ["-i", src, *encode]
    elif action == "audio_to_video":
        if not info["audio"]:
            raise ToolError("That file has no audio.")
        tail = [*H264, "-crf", "23", "-c:a", "aac", "-b:a", "160k", "-shortest"]
        if job.get("image"):
            # Re-save the picture first: a damaged one would make ffmpeg loop forever
            still = out + ".still.png"
            load_image(job["image"]).convert("RGB").save(still)
            fit = "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
            args = ["-loop", "1", "-framerate", "10", "-i", still, "-i", src, "-map", "0:v", "-map", "1:a",
                    "-vf", fit, "-tune", "stillimage", "-t", str(info["duration"]), *tail]
        else:  # no picture: draw a moving sound wave
            wave = ("color=c=0x14121f:s=1280x720:r=25[bg];[0:a]aformat=channel_layouts=mono,"
                    "showwaves=s=1280x360:mode=cline:rate=25:colors=0xf2a65a[w];[bg][w]overlay=0:180:shortest=1[v]")
            args = ["-i", src, "-filter_complex", wave, "-map", "[v]", "-map", "0:a", *tail]
    elif action == "trim":
        start = max(0.0, float(job.get("start") or 0))
        end = float(job.get("end") or info["duration"])
        if start >= info["duration"] or end <= start:
            raise ToolError(f"That time range doesn't fit: the file is {info['duration']:.0f} seconds long.")
        args = ["-ss", str(start), "-i", src, "-t", str(end - start), *encode]
    elif action == "change_speed":
        f = max(0.25, min(4.0, float(job.get("factor") or 1.5)))
        tempo, rest = [], f
        while rest > 2:
            tempo.append("atempo=2"); rest /= 2
        while rest < 0.5:
            tempo.append("atempo=0.5"); rest /= 0.5
        tempo.append(f"atempo={rest:.4f}")
        args = ["-i", src]
        if info["audio"]:
            args += ["-filter:a", ",".join(tempo)]
        args += ["-vn", *acodec] if audio_only else [*H264, "-crf", "22", "-filter:v", f"setpts=PTS/{f},{EVEN}", *acodec]
    elif action == "change_volume":
        if not info["audio"]:
            raise ToolError("That file has no sound.")
        args = ["-i", src, "-filter:a", f"volume={max(0.0, min(5.0, float(job.get('factor') or 1.5)))}", *encode]
    elif not info["video"]:
        raise ToolError("That only works on a video file.")
    elif action == "mute":
        args = ["-i", src, "-an", *H264, "-crf", "22", "-vf", EVEN]
    elif action == "compress":
        small = "scale='trunc(min(1280,iw)/2)*2':-2"
        args = ["-i", src, *H264, "-crf", "30", "-vf", small, "-c:a", "aac", "-b:a", "96k"]
    elif action == "to_gif":
        start = max(0.0, float(job.get("start") or 0))
        length = min(15.0, max(0.5, float(job.get("end") or start + 6) - start))
        vf = "fps=12,scale='min(480,iw)':-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse"
        args = ["-ss", str(start), "-t", str(length), "-i", src, "-filter_complex", vf]
    elif action == "grab_frame":
        args = ["-ss", str(max(0.0, float(job.get("start") or 0))), "-i", src, "-frames:v", "1"]
    elif action == "set_audio":
        if not job.get("audio"):
            raise ToolError("Attach the audio you want to put on the video.")
        args = ["-i", src, "-i", job["audio"], "-map", "0:v", "-map", "1:a", *H264, "-crf", "22", "-vf", EVEN,
                "-c:a", "aac", "-b:a", "160k", "-shortest"]
    elif action == "burn_subtitles":
        # Run in the subtitle's folder so the filter gets a plain file name (no escaping of C:\ paths)
        os.chdir(os.path.dirname(job["subtitles"]))
        style = "FontName=Nirmala UI,FontSize=20,Outline=1.5,MarginV=18"
        vf = f"{EVEN},subtitles={os.path.basename(job['subtitles'])}:force_style='{style}'"
        args = ["-i", src, *H264, "-crf", "22", "-vf", vf, "-c:a", "aac", "-b:a", "160k"]
    else:
        raise ToolError(f"Unknown media action '{action}'.")

    try:
        code, err = ffmpeg([*args, out])
    finally:
        if os.path.exists(out + ".still.png"):
            os.remove(out + ".still.png")
    if code != 0 or not os.path.exists(out) or os.path.getsize(out) == 0:
        sys.stderr.write(err[-1500:])
        raise ToolError("The audio/video conversion failed. The file may be damaged or in an unusual format.")
    return {"duration": probe(out)["duration"]}


# ====================================================================== documents
def cmd_extract_text(job):
    """Text of Word, Excel and PowerPoint files (Gemini reads PDFs and images by itself)."""
    path, limit = job["input"], 400_000
    ext = os.path.splitext(path)[1].lower()
    lines = []
    try:
        if ext == ".docx":
            from docx import Document
            from docx.table import Table
            for block in Document(path).iter_inner_content():
                if isinstance(block, Table):
                    lines += [" | ".join(c.text.strip() for c in row.cells) for row in block.rows]
                elif block.text.strip():
                    level = re.match(r"Heading (\d)", block.style.name if block.style else "")
                    lines.append(("#" * int(level[1]) + " " if level else "") + block.text)
        elif ext == ".xlsx":
            from openpyxl import load_workbook
            for ws in load_workbook(path, read_only=True, data_only=True).worksheets:
                lines.append(f"## Sheet: {ws.title}")
                for row in ws.iter_rows(values_only=True):
                    if any(v is not None for v in row):
                        lines.append(" | ".join("" if v is None else str(v) for v in row))
        elif ext == ".pptx":
            from pptx import Presentation
            for i, slide in enumerate(Presentation(path).slides, 1):
                lines.append(f"## Slide {i}")
                for shape in slide.shapes:
                    if shape.has_text_frame and shape.text_frame.text.strip():
                        lines.append(shape.text_frame.text)
                    if getattr(shape, "has_table", False) and shape.has_table:
                        lines += [" | ".join(c.text for c in row.cells) for row in shape.table.rows]
                if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
                    lines.append("Notes: " + slide.notes_slide.notes_text_frame.text)
        else:
            raise ToolError("I can't read that type of document.")
    except ToolError:
        raise
    except Exception:
        raise ToolError("That document couldn't be opened. It may be damaged or password-protected.")
    text = "\n".join(lines)
    return {"text": text[:limit], "truncated": len(text) > limit}


def cmd_make_docx(job):
    """Simple Markdown -> Word document."""
    from docx import Document

    doc = Document()
    table = []

    def runs(paragraph, text):
        for part in re.split(r"(\*\*.+?\*\*|\*[^*\s][^*]*\*)", text):
            if part.startswith("**") and part.endswith("**") and len(part) > 4:
                paragraph.add_run(part[2:-2]).bold = True
            elif part.startswith("*") and part.endswith("*") and len(part) > 2:
                paragraph.add_run(part[1:-1]).italic = True
            elif part:
                paragraph.add_run(part)

    def flush_table():
        if table:
            cols = max(len(r) for r in table)
            t = doc.add_table(rows=0, cols=cols, style="Table Grid")
            for row in table:
                for cell, value in zip(t.add_row().cells, row):
                    runs(cell.paragraphs[0], value)
            table.clear()

    for line in job["text"].replace("\r\n", "\n").split("\n"):
        if re.match(r"^\s*\|.*\|\s*$", line):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if not all(re.fullmatch(r":?-+:?", c) for c in cells):
                table.append(cells)
            continue
        flush_table()
        if m := re.match(r"^(#{1,4})\s+(.*)", line):
            doc.add_heading(m[2].replace("**", ""), len(m[1]))
        elif m := re.match(r"^\s*[-*•]\s+(.*)", line):
            runs(doc.add_paragraph(style="List Bullet"), m[1])
        elif m := re.match(r"^\s*\d+[.)]\s+(.*)", line):
            runs(doc.add_paragraph(style="List Number"), m[1])
        elif line.strip():
            runs(doc.add_paragraph(), line.strip())
    flush_table()
    doc.save(job["output"])
    return {}


def find_browser():
    import shutil

    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
        for app in ("Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"):
            if base and os.path.exists(os.path.join(base, app)):
                return os.path.join(base, app)
    for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
        if shutil.which(name):
            return shutil.which(name)
    raise ToolError("Making a PDF needs Microsoft Edge or Google Chrome on this computer. I can make a Word file instead.")


def cmd_make_pdf(job):
    """HTML page -> PDF, printed by Edge or Chrome in the background (so every language looks right)."""
    import pathlib
    import shutil
    import tempfile

    browser = find_browser()
    folder = tempfile.mkdtemp()
    try:
        page = pathlib.Path(folder, "page.html")
        page.write_text(job["html"], encoding="utf-8")
        output = os.path.abspath(job["output"])
        subprocess.run([browser, "--headless", "--disable-gpu", f"--user-data-dir={folder}/profile", "--no-first-run",
                        "--no-pdf-header-footer", f"--print-to-pdf={output}", page.as_uri()],
                       capture_output=True, timeout=90)
        if not os.path.exists(output):
            raise ToolError("The PDF couldn't be made. I can make a Word file instead.")
    except subprocess.TimeoutExpired:
        raise ToolError("Making the PDF took too long.")
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    return {"pages": len(open_pdf(job["output"]).pages)}


def open_pdf(path):
    from pypdf import PdfReader

    try:
        doc = PdfReader(path)
        locked = doc.is_encrypted and not doc.decrypt("")
        len(doc.pages)
    except Exception:
        raise ToolError("That PDF couldn't be opened. It may be damaged or password-protected.")
    if locked:
        raise ToolError("That PDF is password-protected.")
    return doc


def page_list(spec, count):
    """'1-3,5' -> [0, 1, 2, 4]"""
    pages = []
    for part in str(spec or f"1-{count}").replace(" ", "").split(","):
        m = re.fullmatch(r"(\d+)(?:-(\d+))?", part)
        if not m:
            raise ToolError("Write the pages like 1-3,5.")
        pages += range(int(m[1]) - 1, min(int(m[2] or m[1]), count))
    pages = [p for p in pages if 0 <= p < count]
    if not pages:
        raise ToolError(f"Those pages don't exist: the PDF has {count} pages.")
    return pages


def cmd_merge_pdfs(job):
    from pypdf import PdfWriter

    out = PdfWriter()
    for path in job["inputs"]:
        out.append(open_pdf(path))
    out.write(job["output"])
    return {"pages": len(out.pages)}


def cmd_extract_pages(job):
    from pypdf import PdfWriter

    doc = open_pdf(job["input"])
    out = PdfWriter()
    for number in page_list(job.get("pages"), len(doc.pages)):
        out.add_page(doc.pages[number])
    out.write(job["output"])
    return {"pages": len(out.pages)}


def cmd_pdf_to_images(job):
    """Writes up to len(outputs) page pictures and says how many were made."""
    import pypdfium2

    pages = page_list(job.get("pages"), len(open_pdf(job["input"]).pages))
    used = pages[: len(job["outputs"])]
    doc = pypdfium2.PdfDocument(job["input"])
    for number, output in zip(used, job["outputs"]):
        doc[number].render(scale=150 / 72).to_pil().convert("RGB").save(output)
    return {"page_numbers": [n + 1 for n in used], "skipped": len(pages) - len(used)}


def cmd_check(job):
    """Can this file be opened? Runs on every upload, so a damaged file never reaches the chat."""
    path, kind = job["input"], job["kind"]
    if kind == "image":
        from PIL import Image

        load_image(path)
        with Image.open(path) as img:
            return {"format": img.format}  # the real format: a .jpg is sometimes a WebP inside
    if kind == "pdf":
        return {"pages": len(open_pdf(path).pages)}
    if kind == "office":
        return {"characters": len(cmd_extract_text(job)["text"])}
    info = probe(path)
    if not info[kind]:
        raise ToolError("That file has no sound I can read." if kind == "audio" else "That video couldn't be opened. It may be damaged.")
    return info


COMMANDS = {
    "check": cmd_check,
    "make_pdf": cmd_make_pdf,
    "merge_pdfs": cmd_merge_pdfs,
    "extract_pages": cmd_extract_pages,
    "pdf_to_images": cmd_pdf_to_images,
    "image": cmd_image,
    "images_to_pdf": cmd_images_to_pdf,
    "media": cmd_media,
    "probe": lambda job: probe(job["input"]),
    "extract_text": cmd_extract_text,
    "make_docx": cmd_make_docx,
}

if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        job = json.load(sys.stdin)
        result = {"ok": True, **COMMANDS[job["cmd"]](job)}
    except ToolError as e:
        result = {"ok": False, "error": str(e)}
    except Exception as e:  # unexpected: details go to the backend log
        import traceback
        traceback.print_exc()
        result = {"ok": False, "error": f"The tool failed ({type(e).__name__})."}
    print(json.dumps(result, ensure_ascii=False))
