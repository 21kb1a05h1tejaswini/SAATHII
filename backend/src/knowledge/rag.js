// Knowledge base: splits documents into chunks, embeds them with Gemini, and finds the chunks
// most related to a question (RAG = retrieval-augmented generation).
import { GoogleGenAI, ApiError } from "@google/genai";
import crypto from "node:crypto";
import { EMBEDDING_MODEL } from "../config.js";
import { Document } from "../models/Document.js";
import { Chunk } from "../models/Chunk.js";

const DIMENSIONS = 768;
const MAX_CHUNK_CHARS = 1500;
const BATCH = 50;
const TOP_K = 5;
const MIN_SCORE = 0.6; // ignore weak matches

let client;
const getClient = () => (client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));
export const ragAvailable = () => Boolean(process.env.GEMINI_API_KEY);

export const hashText = (text) => crypto.createHash("sha256").update(text).digest("hex");

// ---------- Chunking ----------
// Split Markdown/plain text by headings, then by paragraphs so each chunk stays under MAX_CHUNK_CHARS.
export function chunkText(text) {
  const chunks = [];
  let heading = "";
  let buf = [];
  const headings = []; // stack of current headings: ["# Greek", "## Zeus"]

  const flush = () => {
    const body = buf.join("\n").trim();
    buf = [];
    if (!body) return;
    // further split long sections by paragraphs
    let piece = "";
    for (const para of body.split(/\n\s*\n/)) {
      if (piece && piece.length + para.length > MAX_CHUNK_CHARS) {
        chunks.push({ heading, text: piece.trim() });
        piece = "";
      }
      piece += (piece ? "\n\n" : "") + para;
      while (piece.length > MAX_CHUNK_CHARS * 1.5) {
        chunks.push({ heading, text: piece.slice(0, MAX_CHUNK_CHARS) });
        piece = piece.slice(MAX_CHUNK_CHARS);
      }
    }
    if (piece.trim()) chunks.push({ heading, text: piece.trim() });
  };

  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const m = line.match(/^(#{1,4})\s+(.*)$/);
    if (m) {
      flush();
      const level = m[1].length;
      headings.length = level - 1;
      headings[level - 1] = m[2].trim();
      heading = headings.filter(Boolean).join(" › ");
    } else {
      buf.push(line);
    }
  }
  flush();
  return chunks;
}

// ---------- Embeddings ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function embed(texts, taskType) {
  const out = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await getClient().models.embedContent({
          model: EMBEDDING_MODEL,
          contents: texts.slice(i, i + BATCH),
          config: { taskType, outputDimensionality: DIMENSIONS },
        });
        out.push(...res.embeddings.map((e) => normalize(e.values)));
        break;
      } catch (err) {
        // Free tier allows about 100 embeddings per minute: wait and try again
        if (err instanceof ApiError && err.status === 429 && attempt < 6) {
          const wait = Number(err.message.match(/retry in ([\d.]+)s/i)?.[1] ?? 30);
          console.log(`Embedding rate limit reached; waiting ${Math.ceil(wait)}s…`);
          await sleep((wait + 2) * 1000);
          continue;
        }
        throw err;
      }
    }
  }
  return out;
}

function normalize(v) {
  const len = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / len);
}

// ---------- In-memory index (fast enough for thousands of chunks) ----------
let index = null; // [{ id, docId, title, topic, heading, text, embedding: Float32Array }]

export function invalidateIndex() {
  index = null;
}

async function loadIndex() {
  if (index) return index;
  const docs = new Map((await Document.find().lean()).map((d) => [String(d._id), d]));
  const chunks = await Chunk.find().lean();
  index = chunks
    .filter((c) => docs.has(String(c.document)))
    .map((c) => {
      const d = docs.get(String(c.document));
      return { docId: String(d._id), title: d.title, topic: d.topic, heading: c.heading, text: c.text, embedding: Float32Array.from(c.embedding) };
    });
  return index;
}

/** Add a document: chunk it, embed the chunks, save everything. Returns the Document. */
export async function addDocument({ title, filename, source, topic = "general", text }) {
  const chunks = chunkText(text).filter((c) => c.text.length > 20);
  if (!chunks.length) throw new Error("The file has no readable text.");
  // Include title and heading so a chunk keeps its context when found on its own
  const vectors = await embed(
    chunks.map((c) => `${title}${c.heading ? " — " + c.heading : ""}\n${c.text}`),
    "RETRIEVAL_DOCUMENT",
  );
  const doc = await Document.create({
    title, filename, source, topic, hash: hashText(text), chunkCount: chunks.length, charCount: text.length,
  });
  await Chunk.insertMany(chunks.map((c, i) => ({ document: doc._id, heading: c.heading, text: c.text, embedding: vectors[i] })));
  invalidateIndex();
  return doc;
}

export async function removeDocument(id) {
  await Chunk.deleteMany({ document: id });
  await Document.deleteOne({ _id: id });
  invalidateIndex();
}

/**
 * Find knowledge related to a question.
 * Returns { context, sources } — context is text for the prompt, sources are document titles.
 */
export async function retrieve(query, mode) {
  if (!ragAvailable() || !query?.trim()) return { context: "", sources: [] };
  const idx = await loadIndex();
  if (!idx.length) return { context: "", sources: [] };

  const [q] = await embed([query.slice(0, 4000)], "RETRIEVAL_QUERY");
  const scored = idx.map((c) => {
    let s = 0;
    for (let i = 0; i < q.length; i++) s += q[i] * c.embedding[i];
    if (mode && c.topic === mode) s += 0.03; // small boost for the chat's mode
    return { c, s };
  });
  const top = scored.filter((x) => x.s >= MIN_SCORE).sort((a, b) => b.s - a.s).slice(0, TOP_K);
  if (!top.length) return { context: "", sources: [] };

  const context = top
    .map(({ c }) => `[${c.title}${c.heading ? " — " + c.heading : ""}]\n${c.text}`)
    .join("\n\n---\n\n");
  const sources = [...new Set(top.map(({ c }) => c.title))];
  return { context, sources };
}
