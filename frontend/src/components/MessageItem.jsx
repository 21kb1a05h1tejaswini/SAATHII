import { useState } from "react";
import Markdown from "./Markdown.jsx";
import { CopyIcon, RedoIcon } from "./Icons.jsx";
import { textOf } from "../api.js";

const NOTES = {
  refusal: "The assistant declined to answer this request.",
  max_tokens: "The reply hit the length limit and was cut off.",
  stopped: "Stopped.",
};

export default function MessageItem({ message, isLast, onRegenerate, busy }) {
  const [copied, setCopied] = useState(false);
  const text = textOf(message.content);

  if (message.role === "user") {
    const images = message.content.filter((b) => b.type === "image");
    return (
      <div className="msg user">
        {images.length > 0 && (
          <div className="images">
            {images.map((img, i) => (
              <img key={i} alt="" src={`data:${img.source.media_type};base64,${img.source.data}`} />
            ))}
          </div>
        )}
        {text && <div className="bubble">{text}</div>}
      </div>
    );
  }

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="msg assistant">
      <Markdown text={text} />
      {NOTES[message.stopReason] && <div className="note">{NOTES[message.stopReason]}</div>}
      {message.sources?.length > 0 && (
        <div className="sources">
          📚 From the knowledge base: {message.sources.join(" · ")}
        </div>
      )}
      <div className="actions">
        <button title="Copy" onClick={copy}>{copied ? "✓" : <CopyIcon />}</button>
        {isLast && (
          <button title="Regenerate" onClick={onRegenerate} disabled={busy}>
            <RedoIcon />
          </button>
        )}
      </div>
    </div>
  );
}
