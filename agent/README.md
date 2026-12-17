# Scheme Saathi agent 🏛️

A Python AI agent that helps people find Indian government schemes. It powers the **Schemes** mode in Gyan.

```
Gyan UI (React) → Gyan backend (Node) ──HTTP stream──▶ this agent (FastAPI + LangChain) → Gemini
```

## Run

Uses Python 3.11 and the `GEMINI_API_KEY` from `backend/.env`. You don't need a new key.

```
cd agent
py -3.11 -m venv .venv                      (first time only)
.venv\Scripts\python -m pip install -r requirements.txt   (first time only)
.venv\Scripts\python -m app.main
```

- Health check: http://localhost:8000/health
- Interactive API page: http://localhost:8000/docs

Then start Gyan's backend and frontend as usual, and pick **🏛️ Schemes** on the new-chat screen.

## Files

| File | What it does | Concept |
|---|---|---|
| `app/config.py` | Loads the key and model from `.env` | Config |
| `app/prompts.py` | The agent's instructions and honesty rules | Prompt engineering |
| `app/llm.py` | Connects to Gemini through LangChain and streams the answer | **LangChain** chat model, messages, streaming |
| `app/main.py` | Web API (`POST /chat`) that streams Server-Sent Events | FastAPI, SSE |
| `data/schemes/` | Official scheme information, still to be reviewed | Data for RAG (Phase 2) |

## Roadmap

- [x] **Phase 1:** LangChain + Gemini agent, connected to Gyan
- [ ] **Phase 2:** RAG over the official scheme pages (splitter, embeddings, vector store, retriever)
- [ ] **Phase 3:** LangGraph workflow (ask details → search → grade → answer)
- [ ] **Phase 4:** MCP server for scheme tools (works in Claude Desktop too)
- [ ] **Phase 5:** Memory and human approval
- [ ] **Phase 6:** Tracing, evals and deployment
