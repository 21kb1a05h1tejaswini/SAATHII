import Anthropic from "@anthropic-ai/sdk";
import { CLAUDE_MODEL } from "../config.js";
import { withClaudeFiles } from "./claudeFiles.js";

let client;
const getClient = () => (client ??= new Anthropic());

/**
 * Streams a reply. Calls onText(piece) for each piece of text, onThinking() when the model starts reasoning.
 * Returns { content, stopReason } with the full content blocks to store.
 */
export async function streamClaude(messages, { system, effort, files, signal, onText, onThinking }) {
  const stream = getClient().beta.messages.stream(
    {
      model: CLAUDE_MODEL,
      max_tokens: 64000,
      system,
      messages: await withClaudeFiles(messages, files, signal),
      output_config: { effort: ["low", "medium", "high"].includes(effort) ? effort : "medium" },
      // If Claude declines on a safety classifier, the API retries on a fallback model in the same call
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    },
    { signal },
  );

  for await (const event of stream) {
    if (event.type === "content_block_start" && event.content_block.type === "thinking") onThinking();
    else if (event.type === "content_block_delta" && event.delta.type === "text_delta") onText(event.delta.text);
  }
  const final = await stream.finalMessage();
  return { content: final.content, stopReason: final.stop_reason };
}

export function describeClaudeError(err) {
  if (err instanceof Anthropic.CredentialsError || err instanceof Anthropic.AuthenticationError)
    return "Invalid or missing Claude API key. Set ANTHROPIC_API_KEY in backend/.env and restart the backend.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key doesn't have access to that model.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited — please wait a moment and try again.";
  if (err instanceof Anthropic.BadRequestError) return `Bad request: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the Claude API. Check your internet connection.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status ?? ""}: ${err.message}`;
  return null;
}
