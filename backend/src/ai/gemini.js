import { ApiError } from "@google/genai";
import { GEMINI_MODEL } from "../config.js";
import { google, geminiPart, fileText } from "./google.js";
import { createToolbox, toolDeclarations, toolLabel, TOOLS_PROMPT } from "./tools.js";
import { ToolError } from "../media/python.js";

const MAX_TOOL_ROUNDS = 8;
// Every attached file is sent again with each question, so only the newest ones are included
const MAX_MEDIA = 2; // audio and video use the most tokens
const MAX_OTHER = 12;

// One file as Gemini parts: a label with its id, then the content
async function fileParts(file, id, attach, signal) {
  const label = `[${id}: "${file.name}", ${file.kind}]`;
  if (!attach) return [{ text: `${label} (older file, content not attached now; tools can still use it)` }];
  try {
    if (file.kind === "text" || file.kind === "office")
      return [{ text: `${label}\n<file_content>\n${await fileText(file, signal)}\n</file_content>` }];
    return [{ text: label }, await geminiPart(file, signal)];
  } catch (err) {
    if (signal?.aborted || err instanceof ApiError) throw err;
    let reason = "It couldn't be read.";
    if (err instanceof ToolError) reason = err.message;
    else if (err.code === "ENOENT") reason = "It no longer exists on this computer.";
    else console.error(err);
    return [{ text: `${label} (content not available: ${reason})` }];
  }
}

// Convert the stored (Claude-format) history to Gemini's format
async function toGeminiContents(messages, files, signal) {
  const index = new Map(files.map((f, i) => [String(f._id), i]));
  const newest = (kinds, n) => files.filter((f) => kinds.includes(f.kind)).slice(-n);
  const attached = new Set([...newest(["audio", "video"], MAX_MEDIA), ...newest(["image", "pdf", "office", "text"], MAX_OTHER)]);

  const contents = [];
  let made = []; // files the assistant created: shown to the model at the start of the next user message
  for (const m of messages) {
    const parts = [];
    if (m.role === "user" && made.length) {
      parts.push({ text: "[Created by your tools in the previous reply:]" }, ...made);
      made = [];
    }
    for (const b of m.content) {
      if (b.type === "text" && b.text) parts.push({ text: b.text });
      else if (b.type === "image" && b.source?.type === "base64") // photos from older chats
        parts.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data } });
      else if (b.type === "file" && index.has(b.file)) {
        const i = index.get(b.file);
        const fp = await fileParts(files[i], `file_${i + 1}`, attached.has(files[i]), signal);
        (m.role === "user" ? parts : made).push(...fp);
      }
      // thinking and other Claude-only blocks are skipped
    }
    if (parts.length) contents.push({ role: m.role === "assistant" ? "model" : "user", parts });
  }
  return contents;
}

/** Same contract as streamClaude, plus tools: onStatus(label) while one runs, onFile(block) for each file it creates. */
export async function streamGemini(messages, { system, files, chatId, signal, onText, onStatus, onFile }) {
  if (files.length) onStatus("Reading your files");
  const contents = await toGeminiContents(messages, files, signal);
  const created = [];
  const callTool = createToolbox({
    files,
    chatId,
    signal,
    onFile: (block) => {
      created.push(block);
      onFile(block);
    },
  });

  let text = "";
  let finishReason = null;
  for (let round = 0; ; round++) {
    const lastRound = round >= MAX_TOOL_ROUNDS;
    const stream = await google().models.generateContentStream({
      model: GEMINI_MODEL,
      contents,
      config: {
        systemInstruction: `${system}\n\n${TOOLS_PROMPT}`,
        abortSignal: signal,
        tools: [{ functionDeclarations: toolDeclarations }],
        ...(lastRound && { toolConfig: { functionCallingConfig: { mode: "NONE" } } }),
      },
    });

    const parts = []; // sent back unchanged: Gemini signs its function calls and checks the signature
    let first = true;
    for await (const chunk of stream) {
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        parts.push(part);
        if (!part.text || part.thought) continue;
        const piece = first && text ? `\n\n${part.text}` : part.text;
        first = false;
        text += piece;
        onText(piece);
      }
      finishReason = chunk.candidates?.[0]?.finishReason ?? finishReason;
    }

    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (!calls.length || lastRound) break;

    const responses = [];
    for (const call of calls) {
      onStatus(toolLabel(call.name));
      const response = await callTool(call.name, call.args);
      responses.push({ functionResponse: { ...(call.id && { id: call.id }), name: call.name, response } });
    }
    onStatus(null);
    contents.push({ role: "model", parts }, { role: "user", parts: responses });
  }

  const blocked = ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"].includes(finishReason);
  const stopReason = finishReason === "MAX_TOKENS" ? "max_tokens" : blocked && !text ? "refusal" : "end_turn";
  if (!text && created.length) onText((text = "Here you go!"));
  if (!text && stopReason === "end_turn") throw new ToolError("The AI sent an empty reply. Please try again.");
  return { content: [{ type: "text", text }, ...created], stopReason };
}

const KEY_HELP = "Set GEMINI_API_KEY in backend/.env and restart the backend (free key: https://aistudio.google.com/api-keys).";

export function describeGeminiError(err) {
  if (!(err instanceof ApiError)) return process.env.GEMINI_API_KEY ? null : `Missing Gemini API key. ${KEY_HELP}`;
  if (err.status === 400 && /api key/i.test(err.message)) return `Invalid Gemini API key. ${KEY_HELP}`;
  if (err.status === 400 && /token count/i.test(err.message))
    return "These files are too long for one chat. Start a new chat with a shorter file.";
  if (err.status === 401 || err.status === 403) return `Gemini rejected the API key. ${KEY_HELP}`;
  if (err.status === 404) return `Gemini model "${GEMINI_MODEL}" wasn't found. Set GEMINI_MODEL in backend/.env to a current model.`;
  if (err.status === 429) return "Free-tier limit reached for now. Wait a minute (or until tomorrow for the daily limit) and try again.";
  if (err.status === 503) return "Google's AI is very busy right now. Please try again in a moment.";
  return `Gemini error ${err.status}: ${err.message}`;
}
