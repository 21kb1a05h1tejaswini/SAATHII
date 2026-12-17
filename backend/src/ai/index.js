import { PROVIDER } from "../config.js";
import { streamClaude, describeClaudeError } from "./claude.js";
import { streamGemini, describeGeminiError } from "./gemini.js";
import { ToolError } from "../media/python.js";

export const streamReply = PROVIDER === "claude" ? streamClaude : streamGemini;

export function describeAiError(err) {
  if (err instanceof ToolError) return err.message;
  const msg = PROVIDER === "claude" ? describeClaudeError(err) : describeGeminiError(err);
  if (msg) return msg;
  console.error(err);
  return "Something went wrong while generating the reply.";
}
