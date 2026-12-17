// Shared Gemini client and helpers for sending files to it.
import fs from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import { File } from "../models/File.js";
import { pathOf, newStoredName, UPLOAD_DIR } from "../files/store.js";
import { runPython, ToolError } from "../media/python.js";

let client;
export const google = () => (client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

// Formats Gemini accepts as they are; everything else is converted first
const NATIVE = new Set([
  "image/jpeg", "image/png", "image/webp", "application/pdf", "audio/mpeg", "audio/wav", "audio/flac",
  "video/mp4", "video/quicktime", "video/webm", "video/3gpp",
]);

async function convertForGemini(file, signal) {
  const [ext, mime] = { image: ["png", "image/png"], audio: ["mp3", "audio/mpeg"], video: ["mp4", "video/mp4"] }[file.kind];
  const output = path.join(UPLOAD_DIR, newStoredName(ext));
  const job = file.kind === "image" ? { cmd: "image", ops: [] } : { cmd: "media", action: "convert" };
  await runPython({ ...job, input: pathOf(file), output }, signal);
  return { output, mime, temporary: true };
}

/** A Gemini content part for an image, PDF, audio or video file. Uploads it once and reuses it for 48 hours. */
export async function geminiPart(file, signal) {
  if (file.gemini?.uri && new Date(file.gemini.expires) - Date.now() > 30 * 60 * 1000)
    return { fileData: { fileUri: file.gemini.uri, mimeType: file.gemini.mime } };

  const src = NATIVE.has(file.mime) ? { output: pathOf(file), mime: file.mime } : await convertForGemini(file, signal);
  try {
    let up = await google().files.upload({ file: src.output, config: { mimeType: src.mime, abortSignal: signal } });
    for (let i = 0; up.state === "PROCESSING" && i < 150; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      signal?.throwIfAborted();
      up = await google().files.get({ name: up.name });
    }
    if (up.state !== "ACTIVE") throw new ToolError(`Google couldn't process ${file.name}.`);
    file.gemini = { uri: up.uri, mime: src.mime, expires: new Date(up.expirationTime ?? Date.now() + 47 * 3600000) };
    await File.updateOne({ _id: file._id }, { gemini: file.gemini });
    return { fileData: { fileUri: up.uri, mimeType: src.mime } };
  } finally {
    if (src.temporary) await fs.rm(src.output, { force: true });
  }
}

const MAX_TEXT = 400_000; // characters (about 100,000 tokens)

/** Text of a text or Office file. */
export async function fileText(file, signal) {
  if (file.kind === "text") {
    const text = await fs.readFile(pathOf(file), "utf8");
    return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n[The rest of the file was cut off because it is too long.]" : text;
  }
  if (file.text === null || file.text === undefined) {
    const { text, truncated } = await runPython({ cmd: "extract_text", input: pathOf(file) }, signal);
    file.text = (text || "[This document contains no text.]") + (truncated ? "\n[The rest was cut off because it is too long.]" : "");
    await File.updateOne({ _id: file._id }, { text: file.text });
  }
  return file.text;
}
