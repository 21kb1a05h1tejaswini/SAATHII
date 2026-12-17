"""Settings for the Scheme Saathi agent.

The Gemini key is shared with Gyan: it is read from backend/.env, so there is
one place to keep it. agent/.env (optional) can override any value.
"""
import os
from pathlib import Path

from dotenv import load_dotenv

AGENT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(AGENT_DIR / ".env")                        # agent-only overrides (optional)
load_dotenv(AGENT_DIR.parent / "backend" / ".env")     # shared with Gyan (GEMINI_API_KEY)

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
# The agent uses its own variable so it can differ from Gyan's GEMINI_MODEL.
AGENT_MODEL = os.getenv("AGENT_MODEL") or os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite"

HOST = os.getenv("AGENT_HOST", "localhost")  # localhost = only this PC can connect
PORT = int(os.getenv("AGENT_PORT", "8000"))
