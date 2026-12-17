import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Router } from "express";
import mongoose from "mongoose";
import { File } from "../models/File.js";
import {
  UPLOAD_DIR, MAX_UPLOAD_BYTES, newStoredName, typeOf, extOf, registerFile, checkUpload, deleteFiles, pathOf, toBlock,
} from "../files/store.js";
import { transcribeRecording } from "../media/speech.js";
import { describeGeminiError } from "../ai/gemini.js";
import { ToolError } from "../media/python.js";

const router = Router();
const MAX_RECORDING_BYTES = 25 * 1024 * 1024;
const NEWER = { doc: "docx", xls: "xlsx", ppt: "pptx" };

// Write the request body straight to disk, so large videos don't fill the memory. Returns the size.
async function receive(req, target, limit) {
  let size = 0;
  const counter = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      done(size > limit ? new Error("Upload is over the size limit") : null, chunk);
    },
  });
  try {
    await pipeline(req, counter, createWriteStream(target));
    return size;
  } catch (err) {
    await fs.rm(target, { force: true });
    throw err;
  }
}
const tooLarge = (req, limit) => Number(req.headers["content-length"]) > limit;
const cancelled = (err) => ["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET"].includes(err.code);

// Upload one file: POST /api/files?name=holiday.jpg with the raw file as the body
router.post("/", async (req, res) => {
  const name = String(req.query.name ?? "");
  const ext = extOf(name);
  if (!typeOf(name)) {
    const error = NEWER[ext]
      ? `Old .${ext} files aren't supported. Save it as .${NEWER[ext]} and try again.`
      : `I can't open ${ext ? `.${ext}` : "this type of"} files yet.`;
    return res.status(415).json({ error });
  }
  if (tooLarge(req, MAX_UPLOAD_BYTES)) return res.status(413).json({ error: "The file is larger than 200 MB." });

  const stored = newStoredName(ext);
  const target = path.join(UPLOAD_DIR, stored);
  try {
    if (!(await receive(req, target, MAX_UPLOAD_BYTES))) {
      await fs.rm(target, { force: true });
      return res.status(400).json({ error: "The file is empty." });
    }
    const realMime = await checkUpload(stored);
    res.status(201).json(toBlock(await registerFile({ name, stored, origin: "upload", realMime })));
  } catch (err) {
    await fs.rm(target, { force: true });
    if (err instanceof ToolError) return res.status(400).json({ error: err.message });
    if (!cancelled(err)) throw err;
  }
});

// Speech to text for the microphone button: raw recording in, { text } out. The recording isn't kept.
router.post("/transcribe", async (req, res) => {
  if (tooLarge(req, MAX_RECORDING_BYTES)) return res.status(413).json({ error: "That recording is too long." });
  const target = path.join(UPLOAD_DIR, newStoredName("webm"));
  try {
    await receive(req, target, MAX_RECORDING_BYTES);
    res.json({ text: await transcribeRecording(target) });
  } catch (err) {
    if (cancelled(err)) return;
    const error = err instanceof ToolError ? err.message : describeGeminiError(err);
    if (!error) throw err;
    res.status(502).json({ error });
  } finally {
    await fs.rm(target, { force: true });
  }
});

router.param("id", async (req, res, next, id) => {
  try {
    req.file = mongoose.isValidObjectId(id) ? await File.findById(id).lean() : null;
    if (!req.file) return res.status(404).json({ error: "File not found" });
    next();
  } catch (err) {
    next(err);
  }
});

// View, or download with ?download=1. sendFile supports ranges, so audio and video can be skipped through.
router.get("/:id", (req, res) => {
  if (req.query.download) res.attachment(req.file.name);
  res.type(req.file.kind === "text" ? "text/plain; charset=utf-8" : req.file.mime);
  res.set({ "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400" });
  res.sendFile(pathOf(req.file), (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: "File not found" });
  });
});

// Remove an attachment that hasn't been sent yet
router.delete("/:id", async (req, res) => {
  await deleteFiles({ _id: req.file._id, chat: null });
  res.status(204).end();
});

export default router;
