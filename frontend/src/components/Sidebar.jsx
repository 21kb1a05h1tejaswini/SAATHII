import { useState } from "react";
import { PlusIcon, TrashIcon, EditIcon, BookIcon } from "./Icons.jsx";

const DAY = 86400000;
function groupOf(date) {
  const d = new Date(date);
  if (d.toDateString() === new Date().toDateString()) return "Today";
  const age = Date.now() - d.getTime();
  if (age < 7 * DAY) return "Previous 7 days";
  if (age < 30 * DAY) return "Previous 30 days";
  return "Older";
}

export default function Sidebar({ open, chats, currentId, modes, effort, showEffort, onEffort, onNew, onOpen, onRename, onDelete, onKnowledge, onClose }) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState("");

  const q = query.trim().toLowerCase();
  const groups = {};
  for (const c of chats.filter((c) => !q || c.title.toLowerCase().includes(q))) {
    (groups[groupOf(c.updatedAt)] ??= []).push(c);
  }

  const startRename = (c) => {
    setEditingId(c._id);
    setDraft(c.title);
  };
  const finishRename = () => {
    if (draft.trim()) onRename(editingId, draft.trim());
    setEditingId(null);
  };

  return (
    <>
      <aside className={"sidebar" + (open ? " open" : "")}>
        <button className="new-chat" onClick={onNew}>
          <PlusIcon /> New chat
        </button>
        <input className="search" type="search" placeholder="Search chats" value={query} onChange={(e) => setQuery(e.target.value)} />

        <nav className="chat-list">
          {!chats.length && <div className="empty-list">No chats yet</div>}
          {["Today", "Previous 7 days", "Previous 30 days", "Older"].map(
            (label) =>
              groups[label] && (
                <div key={label}>
                  <div className="chat-group">{label}</div>
                  {groups[label].map((c) => (
                    <div key={c._id} className={"chat-item" + (c._id === currentId ? " active" : "")}>
                      {editingId === c._id ? (
                        <input
                          className="rename-input"
                          autoFocus
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={finishRename}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") finishRename();
                            if (e.key === "Escape") setEditingId(null);
                          }}
                        />
                      ) : (
                        <>
                          <button className="name" onClick={() => onOpen(c._id)} onDoubleClick={() => startRename(c)}>
                            <span className="chat-emoji">{modes.find((m) => m.id === c.mode)?.emoji ?? "💬"}</span>
                            {c.title}
                          </button>
                          <button className="del" title="Rename" onClick={() => startRename(c)}>
                            <EditIcon />
                          </button>
                          <button className="del" title="Delete chat" onClick={() => onDelete(c._id)}>
                            <TrashIcon />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              ),
          )}
        </nav>

        <button className="knowledge-btn" onClick={onKnowledge}>
          <BookIcon /> Knowledge base
        </button>

        {showEffort && (
          <div className="sidebar-footer">
            <label htmlFor="effort">Response style</label>
            <select id="effort" value={effort} onChange={(e) => onEffort(e.target.value)}>
              <option value="low">Fast</option>
              <option value="medium">Balanced</option>
              <option value="high">Deep thinking</option>
            </select>
          </div>
        )}
      </aside>
      <div className={"backdrop" + (open ? " show" : "")} onClick={onClose} />
    </>
  );
}
