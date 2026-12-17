// Keeps the files in backend/knowledge/ in sync with the database.
// File names start with their topic: "mythology-greek.md", "study-maths.md", "sports-cricket.md".
// The first "# Heading" in a file is its title.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Document } from "../models/Document.js";
import { addDocument, removeDocument, hashText, ragAvailable } from "./rag.js";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "knowledge");
const TOPICS = ["mythology", "study", "sports", "general"];

export async function syncBuiltinKnowledge() {
  if (!ragAvailable()) {
    console.warn("Knowledge base is off: it needs GEMINI_API_KEY for embeddings.");
    return;
  }
  let files = [];
  try {
    files = (await fs.readdir(DIR)).filter((f) => /\.(md|txt)$/i.test(f));
  } catch {
    return;
  }

  const existing = await Document.find({ source: "builtin" });
  let added = 0;

  for (const filename of files) {
    const text = await fs.readFile(path.join(DIR, filename), "utf8");
    const hash = hashText(text);
    const old = existing.find((d) => d.filename === filename);
    if (old?.hash === hash) continue; // unchanged
    if (old) await removeDocument(old._id);

    const topic = TOPICS.find((t) => filename.toLowerCase().startsWith(t)) ?? "general";
    const title = text.match(/^#\s+(.+)$/m)?.[1].trim() ?? filename.replace(/\.\w+$/, "");
    try {
      const doc = await addDocument({ title, filename, source: "builtin", topic, text });
      console.log(`Knowledge: loaded "${title}" (${doc.chunkCount} chunks)`);
      added++;
    } catch (err) {
      console.error(`Knowledge: couldn't load ${filename}: ${err.message}`);
    }
  }

  // Remove built-in documents whose file was deleted
  for (const d of existing) if (!files.includes(d.filename)) await removeDocument(d._id);

  const total = await Document.countDocuments();
  console.log(`Knowledge base ready: ${total} documents${added ? ` (${added} new or updated)` : ""}`);
}
