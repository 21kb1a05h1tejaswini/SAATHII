import { useEffect, useRef, useState } from "react";
import { AttachIcon, SendIcon, StopIcon } from "./Icons.jsx";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 4;

export default function Composer({ busy, onSend, onStop, placeholder = "Message the assistant…" }) {
  const [text, setText] = useState("");
  const [images, setImages] = useState([]); // [{ media_type, data, url }]
  const inputRef = useRef(null);

  // Grow the textarea with its content
  useEffect(() => {
    const el = inputRef.current;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 220) + "px";
  }, [text]);

  useEffect(() => {
    if (!busy) inputRef.current?.focus();
  }, [busy]);

  const addFiles = (files) => {
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) continue;
      if (file.size > MAX_IMAGE_BYTES) {
        alert(`${file.name} is larger than 5 MB.`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const url = reader.result;
        setImages((prev) =>
          prev.length >= MAX_IMAGES ? prev : [...prev, { media_type: file.type, data: url.split(",")[1], url }],
        );
      };
      reader.readAsDataURL(file);
    }
  };

  const canSend = !busy && (text.trim() || images.length);
  const submit = (e) => {
    e?.preventDefault();
    if (busy) return onStop();
    if (!canSend) return;
    onSend(text.trim(), images.map(({ media_type, data }) => ({ media_type, data })));
    setText("");
    setImages([]);
  };

  return (
    <footer className="composer-wrap">
      <div className="attachments">
        {images.map((img, i) => (
          <div className="thumb" key={i}>
            <img alt="" src={img.url} />
            <button type="button" title="Remove" onClick={() => setImages(images.filter((_, j) => j !== i))}>
              ✕
            </button>
          </div>
        ))}
      </div>
      <form className="composer" onSubmit={submit}>
        <label className="icon-btn attach" title="Attach image">
          <input
            type="file"
            accept={IMAGE_TYPES.join(",")}
            multiple
            hidden
            onChange={(e) => {
              addFiles([...e.target.files]);
              e.target.value = "";
            }}
          />
          <AttachIcon />
        </label>
        <textarea
          ref={inputRef}
          rows={1}
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!busy) submit();
            }
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) {
              e.preventDefault();
              addFiles(files);
            }
          }}
          autoFocus
        />
        <button
          type="submit"
          className={"send" + (busy ? " stop" : "")}
          aria-label={busy ? "Stop" : "Send"}
          disabled={!busy && !canSend}
        >
          {busy ? <StopIcon /> : <SendIcon />}
        </button>
      </form>
      <p className="hint">AI can make mistakes. Check important info.</p>
    </footer>
  );
}
