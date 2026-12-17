// Talks to the backend. In development Vite forwards /api to http://localhost:5000.

async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  info: () => request("/info"),
  listChats: () => request("/chats"),
  createChat: (title, mode) => request("/chats", { method: "POST", body: JSON.stringify({ title, mode }) }),
  getChat: (id) => request(`/chats/${id}`),
  renameChat: (id, title) => request(`/chats/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  deleteChat: (id) => request(`/chats/${id}`, { method: "DELETE" }),
  listKnowledge: () => request("/knowledge"),
  uploadKnowledge: (doc) => request("/knowledge", { method: "POST", body: JSON.stringify(doc) }),
  deleteKnowledge: (id) => request(`/knowledge/${id}`, { method: "DELETE" }),
  addMessage: (id, text, images) =>
    request(`/chats/${id}/messages`, { method: "POST", body: JSON.stringify({ text, images }) }),
};

/**
 * Ask the backend for the assistant's reply and read the streamed events.
 * handlers: { onThinking, onText(piece), onDone(message) }. Throws on error.
 */
export async function streamReply(chatId, { effort, regenerate }, handlers, signal) {
  const res = await fetch(`/api/chats/${chatId}/reply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ effort, regenerate }),
    signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const event = raw.match(/^event: (.*)$/m)?.[1];
      const data = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] ?? "{}");
      if (event === "thinking") handlers.onThinking?.();
      else if (event === "text") handlers.onText?.(data.text);
      else if (event === "done") return handlers.onDone?.(data.message);
      else if (event === "error") throw new Error(data.message);
    }
  }
  throw new Error("The connection closed before the reply finished.");
}

// Plain text of a message's content blocks
export const textOf = (content) =>
  (content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
