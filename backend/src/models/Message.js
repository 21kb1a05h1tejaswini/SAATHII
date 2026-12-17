import mongoose from "mongoose";

// `content` is a list of blocks in Claude's format, e.g.
//   [{ type: "text", text: "hi" }, { type: "image", source: { type: "base64", media_type, data } }]
// Attached and generated files are references: { type: "file", file: <File id>, name, kind, mime, size }
// Assistant messages from Claude also keep their thinking blocks, which must be sent back unchanged.
const messageSchema = new mongoose.Schema(
  {
    chat: { type: mongoose.Schema.Types.ObjectId, ref: "Chat", required: true, index: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: [mongoose.Schema.Types.Mixed], required: true },
    stopReason: { type: String, default: null }, // end_turn | max_tokens | refusal | stopped
    provider: { type: String, default: null }, // which AI wrote it (assistant only)
    // User messages: knowledge-base notes found for this question. Saved so the history sent to the AI
    // never changes between turns (Claude requires an append-only history when it thinks).
    context: { type: String, default: null },
    // Titles of the knowledge documents used (on the question and on its answer)
    sources: { type: [String], default: [] },
  },
  { timestamps: true },
);

messageSchema.index({ chat: 1, createdAt: 1 });

export const Message = mongoose.model("Message", messageSchema);
