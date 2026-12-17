"""The agent's web API. Gyan's Node backend calls POST /chat and streams the reply.

Run:  .venv\\Scripts\\python -m app.main      (from the agent folder)
Docs: http://localhost:8000/docs           (FastAPI makes a test page automatically)
"""
import json
import logging
from typing import Literal

import uvicorn
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .config import AGENT_MODEL, GEMINI_API_KEY, HOST, PORT
from .llm import stream_answer

log = logging.getLogger("scheme-saathi")
app = FastAPI(title="Scheme Saathi agent")


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1)


@app.get("/health")
def health():
    return {"ok": True, "model": AGENT_MODEL, "key": bool(GEMINI_API_KEY)}


def sse(event: str, data: dict) -> str:
    """One Server-Sent Event, the same format Gyan's backend already uses."""
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.post("/chat")
async def chat(req: ChatRequest):
    history = [m.model_dump() for m in req.messages]

    async def events():
        if not GEMINI_API_KEY:
            yield sse("error", {"message": "GEMINI_API_KEY is missing in backend/.env."})
            return
        try:
            async for piece in stream_answer(history):
                yield sse("text", {"text": piece})
            yield sse("done", {})
        except Exception as err:  # show a short reason in the chat, full details in this terminal
            log.exception("Agent failed")
            yield sse("error", {"message": describe_error(err)})

    return StreamingResponse(events(), media_type="text/event-stream")


def describe_error(err: Exception) -> str:
    text = str(err)
    if "API key" in text or "API_KEY" in text:
        return "The Gemini API key was rejected. Check GEMINI_API_KEY in backend/.env."
    if "429" in text or "RESOURCE_EXHAUSTED" in text:
        return "Gemini's free limit was reached. Wait a minute and try again."
    if "503" in text or "UNAVAILABLE" in text or "overloaded" in text:
        return "Gemini is busy right now. Please try again in a moment."
    if "404" in text or "NOT_FOUND" in text:
        return f'Gemini model "{AGENT_MODEL}" was not found. Set AGENT_MODEL in agent/.env.'
    return "The Schemes agent hit an error. Details are in the agent's terminal."


if __name__ == "__main__":
    uvicorn.run("app.main:app", host=HOST, port=PORT, reload=False)
