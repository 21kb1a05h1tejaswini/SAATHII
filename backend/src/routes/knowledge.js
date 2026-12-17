import { Router } from "express";
import mongoose from "mongoose";
import { PDFParse } from "pdf-parse";
import { Document } from "../models/Document.js";
import { addDocument, removeDocument, ragAvailable } from "../knowledge/rag.js";

const router = Router();
const TOPICS = ["mythology", "study", "sports", "general"];
const MAX_CHARS = 2_000_000; // about 500 pages of text

// List documents
router.get("/", async (_req, res) => {
  const docs = await Document.find().sort({ source: 1, title: 1 }).lean();
  res.json(docs.map(({ hash, ...d }) => d));
});

/**
 * Upload a file: { filename, title?, topic?, text } for .txt/.md, or { filename, title?, topic?, pdfBase64 } for .pdf
 */
router.post("/", async (req, res) => {
  if (!ragAvailable()) return res.status(400).json({ error: "The knowledge base needs GEMINI_API_KEY in backend/.env." });

  const { filename = "", title, topic = "general", text, pdfBase64 } = req.body ?? {};
  let content = typeof text === "string" ? text : "";

  if (pdfBase64) {
    const parser = new PDFParse({ data: Buffer.from(pdfBase64, "base64") });
    try {
      content = (await parser.getText()).text;
    } catch {
      return res.status(400).json({ error: "Couldn't read that PDF." });
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  content = content.trim();
  if (content.length < 50) return res.status(400).json({ error: "The file has no readable text (scanned PDFs aren't supported)." });
  if (content.length > MAX_CHARS) return res.status(413).json({ error: "The file is too large (max about 500 pages of text)." });

  try {
    const doc = await addDocument({
      title: String(title || filename.replace(/\.\w+$/, "") || "Untitled").slice(0, 120),
      filename: String(filename).slice(0, 200) || "upload.txt",
      source: "upload",
      topic: TOPICS.includes(topic) ? topic : "general",
      text: content,
    });
    res.status(201).json(doc);
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: `Couldn't process the file: ${err.message}` });
  }
});

// Delete an uploaded document
router.delete("/:id", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Not found" });
  const doc = await Document.findById(req.params.id);
  if (!doc) return res.status(404).json({ error: "Not found" });
  if (doc.source === "builtin")
    return res.status(400).json({ error: "Built-in documents come from backend/knowledge/. Delete the file there instead." });
  await removeDocument(doc._id);
  res.status(204).end();
});

export default router;
