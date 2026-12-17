import express from "express";
import { PORT, PROVIDER, MODEL, MONGODB_URI } from "./config.js";
import { connectDb, isDbReady } from "./db.js";
import chatsRouter from "./routes/chats.js";
import knowledgeRouter from "./routes/knowledge.js";
import filesRouter from "./routes/files.js";
import { cleanUnsent, SUPPORTED } from "./files/store.js";
import { pythonReady } from "./media/python.js";
import { syncBuiltinKnowledge } from "./knowledge/builtin.js";
import { BOT_NAME, MODES } from "./config.js";

const app = express();
app.use(express.json({ limit: "20mb" }));

// Health / info for the frontend
app.get("/api/info", (_req, res) => {
  res.json({
    name: BOT_NAME,
    provider: PROVIDER,
    model: MODEL,
    tools: PROVIDER === "gemini" && pythonReady(), // photo, audio, video and document tools
    voice: Boolean(process.env.GEMINI_API_KEY) && pythonReady(), // microphone
    accept: SUPPORTED, // file extensions
    db: isDbReady() ? "connected" : MONGODB_URI ? "connecting" : "not configured",
    modes: Object.entries(MODES).map(([id, { name, emoji, description }]) => ({ id, name, emoji, description })),
  });
});

// Everything under /api/chats, /api/files and /api/knowledge needs the database
app.use(["/api/chats", "/api/files", "/api/knowledge"], (_req, res, next) => {
  if (isDbReady()) return next();
  res.status(503).json({
    error: MONGODB_URI
      ? "Can't reach the database right now. Check MONGODB_URI in backend/.env and that the database is running."
      : "No database configured. Add your MONGODB_URI to backend/.env and restart the backend.",
  });
});
app.use("/api/chats", chatsRouter);
app.use("/api/files", filesRouter);
app.use("/api/knowledge", knowledgeRouter);

app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// Errors thrown in routes (Express 5 forwards async errors here)
app.use((err, _req, res, _next) => {
  console.error(err);
  if (res.headersSent) return res.end();
  res.status(err.status || 500).json({ error: err.type === "entity.too.large" ? "Request is too large" : "Server error" });
});

// Only this computer can connect, because there is no login. HOST=0.0.0.0 opens it to the network.
app.listen(PORT, process.env.HOST || "localhost", () => {
  console.log(`Backend running at http://localhost:${PORT}  (${PROVIDER}: ${MODEL})`);
  const keyVar = PROVIDER === "claude" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY";
  if (!process.env[keyVar]) console.warn(`Warning: ${keyVar} is not set in backend/.env`);
  if (!pythonReady()) console.warn("Warning: photo, audio and video tools are off. Run `npm run setup` once to install them.");
});

connectDb().then(() => {
  if (!isDbReady()) return;
  cleanUnsent().catch((err) => console.error("File cleanup failed:", err.message));
  syncBuiltinKnowledge().catch((err) => console.error("Knowledge sync failed:", err.message));
});
