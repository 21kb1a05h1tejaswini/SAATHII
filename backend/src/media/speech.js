// Speech to text and text to speech, both with Gemini's free tier.
import fs from "node:fs/promises";
import path from "node:path";
import { ApiError } from "@google/genai";
import { GEMINI_MODEL, TTS_MODELS } from "../config.js";
import { google, geminiPart } from "../ai/google.js";
import { UPLOAD_DIR, newStoredName } from "../files/store.js";
import { runPython, ToolError } from "./python.js";

export const VOICES = ["Kore", "Puck", "Charon", "Aoede", "Fenrir", "Leda", "Orus", "Zephyr"];
export const MAX_SPEECH_CHARS = 5000;

// Some models return raw sound samples without the WAV header players need
function wavHeader(bytes, rate) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + bytes, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(bytes, 40);
  return h;
}

/** Speak text and save it as MP3. Returns the stored file name. */
export async function textToSpeech(text, { voice, style, signal } = {}) {
  const spoken = text.trim();
  if (!spoken) throw new ToolError("There is no text to read aloud.");
  if (spoken.length > MAX_SPEECH_CHARS)
    throw new ToolError(`That's ${spoken.length} characters. The most I can speak at once is ${MAX_SPEECH_CHARS}.`);

  let audio;
  let limited = false;
  for (const model of TTS_MODELS) {
    // each model has its own free daily limit, so try the next one when a limit is reached
    try {
      const res = await google().models.generateContent({
        model,
        contents: `Read this aloud${style ? ` (${style})` : ""}:\n${spoken}`,
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES.includes(voice) ? voice : "Kore" } } },
          abortSignal: signal,
        },
      });
      audio = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (audio) break;
    } catch (err) {
      if (!(err instanceof ApiError) || ![404, 429, 500, 503].includes(err.status)) throw err;
      limited ||= err.status === 429;
    }
  }
  if (!audio)
    throw new ToolError(limited ? "Today's free limit for AI voices is used up. Try again later." : "The voice service didn't answer. Try again.");

  let bytes = Buffer.from(audio.data, "base64");
  if (bytes.toString("latin1", 0, 4) !== "RIFF")
    bytes = Buffer.concat([wavHeader(bytes.length, Number(audio.mimeType?.match(/rate=(\d+)/)?.[1] ?? 24000)), bytes]);

  const wav = path.join(UPLOAD_DIR, newStoredName("wav"));
  const stored = newStoredName("mp3");
  await fs.writeFile(wav, bytes);
  try {
    await runPython({ cmd: "media", action: "convert", input: wav, output: path.join(UPLOAD_DIR, stored) }, signal);
  } finally {
    await fs.rm(wav, { force: true });
  }
  return stored;
}

/** Turn a short microphone recording into text. */
export async function transcribeRecording(filePath, signal) {
  const mp3 = path.join(UPLOAD_DIR, newStoredName("mp3"));
  try {
    await runPython({ cmd: "media", action: "convert", input: filePath, output: mp3 }, signal);
    const data = (await fs.readFile(mp3)).toString("base64");
    const res = await google().models.generateContent({
      model: GEMINI_MODEL,
      contents: [{ role: "user", parts: [
        { inlineData: { mimeType: "audio/mpeg", data } },
        { text: "Write down exactly what is said in this recording, in the language and script it is spoken in. Output only the words. If nobody speaks, output nothing." },
      ] }],
      config: { abortSignal: signal },
    });
    return (res.text ?? "").trim();
  } finally {
    await fs.rm(mp3, { force: true });
  }
}

const srtTime = (s) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/** Subtitles (SRT text) for an audio or video file, optionally translated. */
export async function makeSubtitles(file, { language, signal }) {
  const res = await google().models.generateContent({
    model: GEMINI_MODEL,
    contents: [{ role: "user", parts: [
      await geminiPart(file, signal),
      { text: `Transcribe the speech as subtitles. ${language ? `Translate every line into ${language}.` : "Keep the spoken language."} Each subtitle: at most 12 words, with its start and end in seconds from the beginning. Return an empty list if nobody speaks.` },
    ] }],
    config: {
      abortSignal: signal,
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "array",
        items: {
          type: "object",
          properties: { start: { type: "number" }, end: { type: "number" }, text: { type: "string" } },
          required: ["start", "end", "text"],
        },
      },
    },
  });
  let lines;
  try {
    lines = JSON.parse(res.text);
  } catch {
    throw new ToolError("The subtitles couldn't be created. The recording may be too long.");
  }
  lines = lines.filter((l) => l.text?.trim() && l.end > l.start);
  if (!lines.length) throw new ToolError("I couldn't hear any speech in that file.");
  return lines.map((l, i) => `${i + 1}\n${srtTime(l.start)} --> ${srtTime(l.end)}\n${l.text.trim()}\n`).join("\n");
}
