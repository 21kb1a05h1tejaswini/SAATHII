import mongoose from "mongoose";

const chatSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    mode: { type: String, default: "general" }, // general | mythology | study | sports
  },
  { timestamps: true },
);

chatSchema.index({ updatedAt: -1 });

export const Chat = mongoose.model("Chat", chatSchema);
