import mongoose from "mongoose";

// A searchable piece of a document, with its embedding (a list of numbers that captures its meaning)
const chunkSchema = new mongoose.Schema({
  document: { type: mongoose.Schema.Types.ObjectId, ref: "Document", required: true, index: true },
  heading: { type: String, default: "" },
  text: { type: String, required: true },
  embedding: { type: [Number], required: true },
});

export const Chunk = mongoose.model("Chunk", chunkSchema);
