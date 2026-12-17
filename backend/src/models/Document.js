import mongoose from "mongoose";

// A file in the knowledge base (built-in from backend/knowledge/, or uploaded by the user)
const documentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    filename: { type: String, required: true },
    source: { type: String, enum: ["builtin", "upload"], required: true },
    topic: { type: String, default: "general" }, // mythology | study | sports | general
    hash: { type: String, required: true }, // detects changed built-in files
    chunkCount: { type: Number, default: 0 },
    charCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const Document = mongoose.model("Document", documentSchema);
