import mongoose from "mongoose";
import dns from "node:dns";
import { MONGODB_URI } from "./config.js";

// Some home routers refuse the SRV lookups that mongodb+srv:// links need.
// If that happens, use public DNS servers (Cloudflare, Google) instead.
async function fixSrvDns() {
  if (!MONGODB_URI.startsWith("mongodb+srv://")) return;
  const host = new URL(MONGODB_URI).hostname;
  try {
    await dns.promises.resolveSrv(`_mongodb._tcp.${host}`);
  } catch {
    console.warn("Local DNS can't resolve the MongoDB address; using public DNS (1.1.1.1, 8.8.8.8).");
    dns.setServers(["1.1.1.1", "8.8.8.8"]);
  }
}

mongoose.set("bufferCommands", false); // fail fast instead of hanging when the DB is down

export const isDbReady = () => mongoose.connection.readyState === 1;

export async function connectDb() {
  if (!MONGODB_URI) {
    console.warn("MONGODB_URI is not set in backend/.env — chats can't be saved until you add it.");
    return;
  }
  await fixSrvDns();
  mongoose.connection.on("connected", () => console.log("MongoDB connected"));
  mongoose.connection.on("disconnected", () => console.warn("MongoDB disconnected"));

  // Keep retrying so the server recovers if the DB starts later
  for (;;) {
    try {
      await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
      return;
    } catch (err) {
      console.error(`MongoDB connection failed: ${err.message}. Retrying in 10s…`);
      await new Promise((r) => setTimeout(r, 10000));
    }
  }
}
