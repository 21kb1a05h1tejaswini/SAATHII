import mongoose from "mongoose";

// A file the user attached or a tool created. The bytes live on disk in backend/uploads/
// (the free MongoDB plan only has 512 MB), this record describes them.
const fileSchema = new mongoose.Schema(
  {
    chat: { type: mongoose.Schema.Types.ObjectId, ref: "Chat", default: null, index: true }, // null until sent
    name: { type: String, required: true },
    stored: { type: String, required: true }, // file name inside backend/uploads/
    mime: { type: String, required: true },
    kind: { type: String, enum: ["image", "audio", "video", "pdf", "office", "text"], required: true },
    size: { type: Number, default: 0 },
    origin: { type: String, enum: ["upload", "generated"], default: "upload" },
    text: { type: String, default: null }, // extracted text (Word, Excel, PowerPoint)
    gemini: { uri: String, mime: String, expires: Date }, // copy in Google's Files API (kept there for 48 h)
  },
  { timestamps: true },
);

export const File = mongoose.model("File", fileSchema);
