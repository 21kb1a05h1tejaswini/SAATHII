// Sends a chat to the Python agent (agent/app/main.py) and streams its reply back.
// Used by modes marked `agent: true` in config.js (the Schemes mode).
import { AGENT_URL } from "../config.js";
import { ToolError } from "../media/python.js";

const NOT_RUNNING =
  "The Schemes agent isn't running. Start it in a new terminal: cd agent, then .venv\\Scripts\\python -m app.main";

// Gyan stores messages as content blocks; the agent only needs plain text
function toAgentMessages(history) {
  return history
    .map(({ role, content }) => {
      const text = content
        .map((b) => (b.type === "text" ? b.text : b.type === "file" ? `[attached file: ${b.name}]` : ""))
        .filter(Boolean)
        .join("\n");
      return { role, text };
    })
    .filter((m) => m.text);
}

export async function streamAgent(history, { signal, onText }) {
  let res;
  try {
    res = await fetch(`${AGENT_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: toAgentMessages(history) }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ToolError(NOT_RUNNING);
  }
  if (!res.ok) throw new ToolError(`The Schemes agent answered with an error (${res.status}).`);

  // Read the Server-Sent Events stream: "event: text\ndata: {...}\n\n"
  let text = "";
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const bytes of res.body) {
    buffer += decoder.decode(bytes, { stream: true });
    let end;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = raw.match(/^event: (.*)$/m)?.[1];
      const data = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] ?? "{}");
      if (event === "text") {
        text += data.text;
        onText(data.text);
      } else if (event === "error") {
        throw new ToolError(data.message);
      } else if (event === "done") {
        return { content: [{ type: "text", text }], stopReason: "end_turn" };
      }
    }
  }
  throw new ToolError("The Schemes agent stopped before finishing. Please try again.");
}
