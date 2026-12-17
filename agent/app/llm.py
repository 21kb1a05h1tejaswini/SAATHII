"""Phase 1: LangChain basics.

LangChain gives one interface for every AI provider. To switch to Claude later you'd change only
the string "google_genai:..." to "anthropic:..." (and install langchain-anthropic).
"""
from langchain.chat_models import init_chat_model
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage

from .config import AGENT_MODEL, GEMINI_API_KEY
from .prompts import SYSTEM_PROMPT

# 1. The chat model (Gyan the intern, from the story)
llm = init_chat_model(f"google_genai:{AGENT_MODEL}", api_key=GEMINI_API_KEY)


# 2. Turn the chat history from Gyan's backend into LangChain message objects
def to_messages(history: list[dict]) -> list[BaseMessage]:
    messages: list[BaseMessage] = [SystemMessage(SYSTEM_PROMPT)]
    for m in history:
        if m["role"] == "user":
            messages.append(HumanMessage(m["text"]))
        else:
            messages.append(AIMessage(m["text"]))
    return messages


# 3. Ask the model and stream the answer piece by piece
async def stream_answer(history: list[dict]):
    async for chunk in llm.astream(to_messages(history)):
        if chunk.text:
            yield chunk.text
