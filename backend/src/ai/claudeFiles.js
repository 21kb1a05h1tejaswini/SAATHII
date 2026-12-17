// Turns file references in the history into content Claude can read (images, PDFs, text and Office files).
import fs from "node:fs/promises";
import path from "node:path";
import { pathOf, newStoredName, UPLOAD_DIR } from "../files/store.js";
import { runPython } from "../media/python.js";
import { fileText } from "./google.js";

const IMAGES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const base64 = async (p) => (await fs.readFile(p)).toString("base64");

async function imageBlock(file, signal) {
  const asImage = (media_type, data) => ({ type: "image", source: { type: "base64", media_type, data } });
  if (IMAGES.includes(file.mime) && file.size < 3.5 * 1024 * 1024) return asImage(file.mime, await base64(pathOf(file)));
  // Too large or an unusual format: send a smaller JPG
  const copy = path.join(UPLOAD_DIR, newStoredName("jpg"));
  try {
    await runPython({ cmd: "image", input: pathOf(file), output: copy, ops: [], max_kb: 3000 }, signal);
    return asImage("image/jpeg", await base64(copy));
  } finally {
    await fs.rm(copy, { force: true });
  }
}

async function toClaude(block, files, signal) {
  const file = files.find((f) => String(f._id) === block.file);
  if (file?.kind === "image") return imageBlock(file, signal);
  if (file?.kind === "pdf" && file.size < 20 * 1024 * 1024)
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: await base64(pathOf(file)) } };
  if (file?.kind === "text" || file?.kind === "office")
    return { type: "text", text: `[File "${file.name}"]\n<file_content>\n${await fileText(file, signal)}\n</file_content>` };
  return { type: "text", text: `[File "${block.name}" can't be opened here]` };
}

export function withClaudeFiles(messages, files, signal) {
  return Promise.all(
    messages.map(async ({ role, content }) => {
      if (!content.some((b) => b.type === "file")) return { role, content };
      // Files made by Gemini's tools always come after some text, so this never leaves a message empty
      if (role === "assistant") return { role, content: content.filter((b) => b.type !== "file") };
      return { role, content: await Promise.all(content.map((b) => (b.type === "file" ? toClaude(b, files, signal) : b))) };
    }),
  );
}
