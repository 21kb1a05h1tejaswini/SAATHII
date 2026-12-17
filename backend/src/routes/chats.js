import { Router } from "express";
import mongoose from "mongoose";
import { Chat } from "../models/Chat.js";
import { Message } from "../models/Message.js";
import { File } from "../models/File.js";
import { deleteFiles, toBlock } from "../files/store.js";
import { streamReply, describeAiError } from "../ai/index.js";
import { streamAgent } from "../ai/agent.js";
import { PROVIDER, MODES, systemPromptFor } from "../config.js";
import { retrieve } from "../knowledge/rag.js";

const router = Router();

const MAX_FILES = 10; // per message

// Load the chat named in :id, or 404
router.param("id", async (req, res, next, id) => {
  try {
    if (!mongoose.isValidObjectId(id)) return res.status(404).json({ error: "Chat not found" });
    req.chat = await Chat.findById(id);
    if (!req.chat) return res.status(404).json({ error: "Chat not found" });
    next();
  } catch (err) {
    next(err);
  }
});

// List chats (newest first), optional ?q= search on title
router.get("/", async (req, res) => {
  const q = String(req.query.q ?? "").trim();
  const filter = q ? { title: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } } : {};
  const chats = await Chat.find(filter).sort({ updatedAt: -1 }).limit(500).lean();
  res.json(chats);
});

// Create a chat
router.post("/", async (req, res) => {
  const title = String(req.body?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "New chat";
  const mode = MODES[req.body?.mode] ? req.body.mode : "general";
  const chat = await Chat.create({ title, mode });
  res.status(201).json(chat);
});

// One chat with its messages
router.get("/:id", async (req, res) => {
  const messages = await Message.find({ chat: req.chat._id }).sort({ createdAt: 1 }).lean();
  res.json({ chat: req.chat, messages });
});

// Rename
router.patch("/:id", async (req, res) => {
  const title = String(req.body?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!title) return res.status(400).json({ error: "Title can't be empty" });
  req.chat.title = title;
  await req.chat.save();
  res.json(req.chat);
});

// Delete a chat with its messages and files
router.delete("/:id", async (req, res) => {
  await Message.deleteMany({ chat: req.chat._id });
  await deleteFiles({ chat: req.chat._id });
  await req.chat.deleteOne();
  res.status(204).end();
});

// Add a user message: { text, files: [ids of uploaded files] }
router.post("/:id/messages", async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  const ids = Array.isArray(req.body?.files) ? [...new Set(req.body.files.map(String))] : [];

  if (!text && !ids.length) return res.status(400).json({ error: "Message is empty" });
  if (ids.length > MAX_FILES) return res.status(400).json({ error: `At most ${MAX_FILES} files per message` });
  if (!ids.every((id) => mongoose.isValidObjectId(id))) return res.status(400).json({ error: "Unknown file" });

  const found = await File.find({ _id: { $in: ids }, chat: null });
  const files = ids.map((id) => found.find((f) => String(f._id) === id));
  if (files.includes(undefined)) return res.status(400).json({ error: "An attached file is missing. Please attach it again." });
  if (PROVIDER === "claude" && files.some((f) => ["audio", "video"].includes(f.kind)))
    return res.status(400).json({ error: "Audio and video only work with Gemini (AI_PROVIDER=gemini in backend/.env)." });

  await File.updateMany({ _id: { $in: ids } }, { chat: req.chat._id });
  const content = files.map(toBlock);
  if (text) content.push({ type: "text", text });

  const message = await Message.create({ chat: req.chat._id, role: "user", content });
  req.chat.updatedAt = new Date();
  await req.chat.save();
  res.status(201).json(message);
});

/**
 * Generate the assistant's reply to the latest user message: { effort, regenerate }
 * Streams Server-Sent Events:
 *   thinking {}            the model started reasoning (Claude)
 *   text     { text }      a piece of the answer
 *   status   { label }     a step is running, e.g. "Editing your photo" (null when it finished)
 *   file     { file }      a tool created this file
 *   done     { message }   the saved assistant message
 *   error    { message }
 */
router.post("/:id/reply", async (req, res) => {
  const { effort = "medium", regenerate = false } = req.body ?? {};

  if (regenerate) {
    const last = await Message.findOne({ chat: req.chat._id }).sort({ createdAt: -1 });
    if (last?.role === "assistant") {
      await deleteFiles({ _id: { $in: fileIds(last.content) }, origin: "generated" });
      await last.deleteOne();
    }
  }
  const history = await Message.find({ chat: req.chat._id }).sort({ createdAt: 1 }).lean();
  const question = history.at(-1);
  if (question?.role !== "user") return res.status(400).json({ error: "Nothing to reply to" });

  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });

  // Look up the knowledge base once per question, and keep the result with the question
  // (a regenerated reply reuses the notes already saved with the question)
  let sources = question.sources ?? [];
  const useAgent = Boolean(MODES[req.chat.mode]?.agent); // Schemes mode: the Python agent answers
  if (useAgent) question.context ??= ""; // the agent does its own search, so skip Gyan's knowledge base
  if (fileIds(question.content).length) question.context ??= ""; // questions about a file are answered from the file
  if (question.context === null || question.context === undefined) {
    try {
      const found = await retrieve(questionText(history), req.chat.mode);
      question.context = found.context;
      sources = found.sources;
      await Message.updateOne({ _id: question._id }, { context: found.context, sources });
    } catch (err) {
      console.error("Knowledge search failed:", err.message);
      question.context = "";
    }
  }

  let partial = "";
  const created = [];
  const save = async (content, stopReason) => {
    const message = await Message.create({
      chat: req.chat._id, role: "assistant", content, stopReason, provider: PROVIDER, sources,
    });
    req.chat.updatedAt = new Date();
    await req.chat.save();
    return message;
  };

  try {
    const files = await File.find({ chat: req.chat._id }).sort({ createdAt: 1, _id: 1 }).lean();
    const stream = useAgent ? streamAgent : streamReply;
    const { content, stopReason } = await stream(
      history.map(toApiMessage),
      {
        system: systemPromptFor(req.chat.mode),
        effort,
        files,
        chatId: req.chat._id,
        signal: abort.signal,
        onThinking: () => send("thinking", {}),
        onStatus: (label) => send("status", { label }),
        onFile: (file) => {
          created.push(file);
          send("file", { file });
        },
        onText: (piece) => {
          partial += piece;
          send("text", { text: piece });
        },
      },
    );
    const message = await save(content, stopReason);
    send("done", { message });
  } catch (err) {
    if (abort.signal.aborted) {
      // User pressed Stop: keep what arrived so far
      if (partial || created.length)
        await save([{ type: "text", text: partial || "Here's what was finished:" }, ...created], "stopped").catch(console.error);
      return;
    }
    await deleteFiles({ _id: { $in: created.map((f) => f.file) } }).catch(console.error); // Retry makes them again
    send("error", { message: describeAiError(err) });
  }
  res.end();
});

const fileIds = (content) => content.filter((b) => b.type === "file").map((b) => b.file);

// The text used to search the knowledge base: the question, plus the previous question for follow-ups
function questionText(history) {
  const users = history.filter((m) => m.role === "user");
  const text = (m) => (m?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join(" ");
  const last = text(users.at(-1));
  return last.length < 60 && users.length > 1 ? `${text(users.at(-2))}\n${last}` : last;
}

// What the AI sees: user messages carry their knowledge notes before the question
function toApiMessage({ role, content, context }) {
  if (role !== "user" || !context) return { role, content };
  const notes = { type: "text", text: `<reference_notes>\n${context}\n</reference_notes>` };
  return { role, content: [notes, ...content] };
}

export default router;
