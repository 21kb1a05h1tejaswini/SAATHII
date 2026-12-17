// Saves files in backend/uploads/ and keeps their records in MongoDB.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { File } from "../models/File.js";
import { pythonReady, runPython } from "../media/python.js";

export const UPLOAD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "uploads");
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
await fs.mkdir(UPLOAD_DIR, { recursive: true });

// extension -> [kind, mime type]. Anything not listed here is refused.
const TYPES = {
  jpg: ["image", "image/jpeg"], jpeg: ["image", "image/jpeg"], png: ["image", "image/png"], webp: ["image", "image/webp"],
  gif: ["image", "image/gif"], bmp: ["image", "image/bmp"], tif: ["image", "image/tiff"], tiff: ["image", "image/tiff"],
  mp3: ["audio", "audio/mpeg"], wav: ["audio", "audio/wav"], m4a: ["audio", "audio/mp4"], aac: ["audio", "audio/aac"],
  ogg: ["audio", "audio/ogg"], opus: ["audio", "audio/ogg"], flac: ["audio", "audio/flac"], weba: ["audio", "audio/webm"],
  mp4: ["video", "video/mp4"], mov: ["video", "video/quicktime"], webm: ["video", "video/webm"], mkv: ["video", "video/x-matroska"],
  avi: ["video", "video/x-msvideo"], "3gp": ["video", "video/3gpp"], m4v: ["video", "video/mp4"],
  pdf: ["pdf", "application/pdf"],
  docx: ["office", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  xlsx: ["office", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  pptx: ["office", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
};
for (const ext of "txt md csv tsv json xml yaml yml log srt vtt html css js jsx ts tsx py java c cpp h cs go rs php rb sql sh ini".split(" "))
  TYPES[ext] = ["text", "text/plain"];

export const extOf = (name) => path.extname(String(name)).slice(1).toLowerCase();
export const typeOf = (name) => TYPES[extOf(name)] ?? null;
export const SUPPORTED = Object.keys(TYPES);

// Random names on disk: a user-supplied name never becomes part of a path
export const newStoredName = (ext) => `${crypto.randomUUID()}.${ext}`;
export const pathOf = (file) => path.join(UPLOAD_DIR, file.stored);

const cleanName = (name) =>
  path.basename(String(name).replaceAll("\\", "/")).replace(/[\u0000-\u001f<>:"|?*]/g, "_").slice(-120) || "file";

const IMAGE_MIME = { JPEG: "image/jpeg", MPO: "image/jpeg", PNG: "image/png", WEBP: "image/webp", GIF: "image/gif", BMP: "image/bmp", TIFF: "image/tiff" };

/** Opens an uploaded file to see if it works. Throws a ToolError if not; returns its real type if the name is wrong. */
export async function checkUpload(stored) {
  const [kind] = typeOf(stored);
  if (kind === "text" || !pythonReady()) return undefined;
  const { format } = await runPython({ cmd: "check", kind, input: path.join(UPLOAD_DIR, stored) });
  return IMAGE_MIME[format];
}

/** Record a file that is already in UPLOAD_DIR under `stored`. */
export async function registerFile({ name, stored, origin, chat = null, realMime }) {
  const [kind, mime] = typeOf(name);
  const { size } = await fs.stat(path.join(UPLOAD_DIR, stored));
  return File.create({ name: cleanName(name), stored, kind, mime: realMime ?? mime, size, origin, chat });
}

export async function deleteFiles(filter) {
  const files = await File.find(filter).lean();
  await Promise.all(files.map((f) => fs.rm(pathOf(f), { force: true })));
  await File.deleteMany({ _id: { $in: files.map((f) => f._id) } });
}

// Attached but never sent: remove after a day
export const cleanUnsent = () => deleteFiles({ chat: null, createdAt: { $lt: new Date(Date.now() - 86400000) } });

/** The part of a file that is stored inside a chat message. */
export const toBlock = (f) => ({ type: "file", file: String(f._id), name: f.name, kind: f.kind, mime: f.mime, size: f.size });
