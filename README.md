# SAATHII

An AI assistant with a chat app (Gyan) and a GenAI agent (Scheme Saathi) that helps people find government schemes.

A ChatGPT-style chatbot with a **React** frontend, a **Node/Express** backend and a **MongoDB** database.
The AI is **Google Gemini** (free tier) or **Claude** (paid API), chosen in `backend/.env`.

```
pp1/
├── backend/    Express API + MongoDB + AI providers   → npm start  (http://localhost:5001)
├── frontend/   React + Vite chat UI                   → npm start  (http://localhost:5173)
└── agent/      Scheme Saathi: Python AI agent (LangChain, FastAPI) for the 🏛️ Schemes mode  (http://localhost:8000)
```

**🏛️ Schemes mode:** helps people find Indian government welfare schemes. It's answered by a separate
Python agent built step by step with LangChain → RAG → LangGraph → MCP. Setup, files and roadmap are in [agent/README.md](agent/README.md).

## How it works

```
Chat UI (React) ──message──▶ Backend API (Express) ──prompt──▶ AI module ──API call──▶ Gemini / Claude
      ▲                         │      ▲                    (system prompt + history)          │
      └─────────stream──────────┘      │                                                       │
                                  save │ load                                                  │
                                       ▼                                                       │
                                 MongoDB (chats, messages)           .env (keys, model) ───────┘
```

1. You send a message from the UI.
2. The backend saves it in MongoDB and loads the chat's history.
3. The AI module adds the system prompt and sends the history to Gemini or Claude.
4. The reply streams back word by word.
5. The UI shows it live, and the backend saves the finished reply.

| Part | Where |
|---|---|
| Chat UI | `frontend/src/App.jsx`, `frontend/src/components/` |
| Backend API | `backend/src/server.js`, `backend/src/routes/chats.js` |
| AI module (prompt builder) | `backend/src/ai/` (`gemini.js`, `claude.js`), system prompt in `backend/src/config.js` |
| Database | `backend/src/db.js`, `backend/src/models/` (`Chat`, `Message`, `Document`, `Chunk`) |
| Knowledge base (RAG) | `backend/knowledge/*.md` (built-in notes), `backend/src/knowledge/` (search) |
| Modes and personality | `MODES` and `BOT_NAME` in `backend/src/config.js` |
| Config and secrets | `backend/.env` |

## Setup

### 1. Database (your own MongoDB)

Put your connection string in `backend/.env`:
```
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/chatbot
```
Free option: create an account at https://www.mongodb.com/cloud/atlas/register, make a free **M0** cluster,
add a database user, allow your IP under **Network Access**, then click **Connect → Drivers** to copy the string.
Add a database name (e.g. `/chatbot`) before the `?` in the string.

(`mongodb://localhost:27017/chatbot` works only if MongoDB Server is installed and running on your PC.
MongoDB Compass is just a viewer: you can use it to look at the `chats` and `messages` collections.)

### 2. AI key

Free Gemini key: https://aistudio.google.com/api-keys → **Create API key**, then in `backend/.env`:
```
AI_PROVIDER=gemini
GEMINI_API_KEY=your-key
```
For Claude instead: `AI_PROVIDER=claude` and `ANTHROPIC_API_KEY=sk-ant-...` (from https://platform.claude.com, needs credits).

### 3. Run (two terminals)

```
cd backend
npm install
npm start
```
```
cd frontend
npm install
npm start
```
The browser opens at http://localhost:5173.

## Modes and knowledge base

- **Modes:** General 💬, Mythology 🕉️, Study Tutor 📚, Sports ⚽. Pick one on the new-chat screen; each has its own expert instructions (`MODES` in `backend/src/config.js`).
- **Knowledge base:** before answering, the backend searches its documents and gives the best matches to the AI. Answers show which documents were used.
  - Built-in documents live in `backend/knowledge/`. File names start with their topic (`mythology-`, `study-`, `sports-`). Edit or add `.md` files there and restart the backend: changed files are re-indexed automatically.
  - Upload your own `.txt`, `.md` or `.pdf` files from **Knowledge base** in the sidebar.
  - Search uses Gemini embeddings (`gemini-embedding-001`, free; about 100 per minute on the free tier, so big uploads may pause briefly).
- **Name:** set `BOT_NAME` in `backend/.env`.

## Token limits

| Model | Reads at once | Longest reply |
|---|---|---|
| Gemini 3.5 Flash-Lite | 1,048,576 tokens | 65,536 tokens |
| Claude Sonnet 5.5 | 1,000,000 tokens | 128,000 (this app allows 64,000) |

1,000 tokens ≈ 750 English words. The free tier also has per-minute and per-day limits: https://aistudio.google.com/rate-limit

## API

| Method | Path | |
|---|---|---|
| GET | `/api/info` | Provider, model, database status |
| GET | `/api/chats` | List chats |
| POST | `/api/chats` | Create a chat `{ title, mode }` |
| GET | `/api/chats/:id` | A chat and its messages |
| PATCH | `/api/chats/:id` | Rename `{ title }` |
| DELETE | `/api/chats/:id` | Delete a chat and its messages |
| POST | `/api/chats/:id/messages` | Add a user message `{ text, images }` |
| POST | `/api/chats/:id/reply` | Stream the AI reply (Server-Sent Events) `{ effort, regenerate }` |
| GET | `/api/knowledge` | List knowledge documents |
| POST | `/api/knowledge` | Upload `{ filename, topic, text }` or `{ filename, topic, pdfBase64 }` |
| DELETE | `/api/knowledge/:id` | Remove an uploaded document |

## Settings (`backend/.env`)

| Variable | Default | |
|---|---|---|
| `MONGODB_URI` | none | Your MongoDB connection string |
| `BOT_NAME` | `Gyan` | The chatbot's name |
| `AI_PROVIDER` | `gemini` | `gemini` or `claude` |
| `GEMINI_API_KEY` | none | Needed for Gemini |
| `ANTHROPIC_API_KEY` | none | Needed for Claude |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | |
| `CLAUDE_MODEL` | `claude-sonnet-5-5` | |
| `PORT` | `5001` | If you change it, also change the proxy in `frontend/vite.config.js` |

## Notes

- **Gemini free tier:** has rate limits, and Google may use free-tier chats to improve its products.
- **Windows Smart App Control:** this PC blocks some native build files. `frontend/package.json` therefore uses
  Vite 6 with Rollup's WebAssembly build (`"overrides"`). Keep that if you see "An Application Control policy has blocked this file".
- **Personality:** change the bot's personality by editing `SYSTEM_PROMPT` in `backend/src/config.js`.
