import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { TrashIcon } from "./Icons.jsx";

const MAX_FILE_BYTES = 15 * 1024 * 1024;

// Read a File as text or base64 (for PDFs)
function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read the file"));
    if (file.name.toLowerCase().endsWith(".pdf")) {
      reader.onload = () => resolve({ pdfBase64: String(reader.result).split(",")[1] });
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => resolve({ text: String(reader.result) });
      reader.readAsText(file);
    }
  });
}

export default function KnowledgePanel({ modes, onClose }) {
  const [docs, setDocs] = useState([]);
  const [topic, setTopic] = useState("general");
  const [status, setStatus] = useState(null); // { type: "info" | "error", text }
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  const load = () =>
    api
      .listKnowledge()
      .then(setDocs)
      .catch((err) => setStatus({ type: "error", text: err.message }));

  useEffect(() => {
    load();
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const upload = async (files) => {
    setUploading(true);
    for (const file of files) {
      if (!/\.(txt|md|pdf)$/i.test(file.name)) {
        setStatus({ type: "error", text: `${file.name}: only .txt, .md and .pdf files are supported.` });
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setStatus({ type: "error", text: `${file.name} is larger than 15 MB.` });
        continue;
      }
      try {
        setStatus({ type: "info", text: `Reading and indexing ${file.name}…` });
        const body = await readFile(file);
        const doc = await api.uploadKnowledge({ filename: file.name, topic, ...body });
        setStatus({ type: "info", text: `Added "${doc.title}" (${doc.chunkCount} sections).` });
      } catch (err) {
        setStatus({ type: "error", text: `${file.name}: ${err.message}` });
      }
    }
    setUploading(false);
    load();
  };

  const remove = async (doc) => {
    if (!confirm(`Remove "${doc.title}" from the knowledge base?`)) return;
    try {
      await api.deleteKnowledge(doc._id);
      load();
    } catch (err) {
      setStatus({ type: "error", text: err.message });
    }
  };

  const topicName = (id) => {
    const m = modes.find((x) => x.id === id);
    return m ? `${m.emoji} ${m.name}` : id;
  };
  const builtin = docs.filter((d) => d.source === "builtin");
  const uploads = docs.filter((d) => d.source === "upload");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>📚 Knowledge base</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="muted">
          The assistant searches these documents before answering and uses what it finds. Add your own notes, books or
          syllabus as .txt, .md or .pdf files.
        </p>

        <div className="upload-row">
          <select value={topic} onChange={(e) => setTopic(e.target.value)} disabled={uploading}>
            {modes.map((m) => (
              <option key={m.id} value={m.id}>{m.emoji} {m.name}</option>
            ))}
          </select>
          <button className="primary" disabled={uploading} onClick={() => fileRef.current.click()}>
            {uploading ? "Uploading…" : "Upload files"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.pdf"
            multiple
            hidden
            onChange={(e) => {
              upload([...e.target.files]);
              e.target.value = "";
            }}
          />
        </div>
        {status && <div className={"status-line " + status.type}>{status.text}</div>}

        <h3>Your uploads ({uploads.length})</h3>
        {!uploads.length && <div className="muted small">Nothing uploaded yet.</div>}
        {uploads.map((d) => (
          <div className="doc-row" key={d._id}>
            <div>
              <div className="doc-title">{d.title}</div>
              <div className="muted small">{topicName(d.topic)} · {d.chunkCount} sections · {d.filename}</div>
            </div>
            <button className="icon-btn" title="Remove" onClick={() => remove(d)}><TrashIcon /></button>
          </div>
        ))}

        <h3>Built-in ({builtin.length})</h3>
        {builtin.map((d) => (
          <div className="doc-row" key={d._id}>
            <div>
              <div className="doc-title">{d.title}</div>
              <div className="muted small">{topicName(d.topic)} · {d.chunkCount} sections</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
