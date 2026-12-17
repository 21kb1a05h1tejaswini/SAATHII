// Loads settings from backend/.env
try {
  process.loadEnvFile();
} catch {}

export const PORT = Number(process.env.PORT) || 5001;
export const MONGODB_URI = process.env.MONGODB_URI || "";

export const PROVIDER = (process.env.AI_PROVIDER || "gemini").toLowerCase();
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
// Voices: each model has its own free daily limit, so they are tried in this order
export const TTS_MODELS = [
  "gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts",
];
// Optional and paid: lets the AI generate images and repaint photos
export const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "";

export const MODEL = PROVIDER === "claude" ? CLAUDE_MODEL : GEMINI_MODEL;

// Knowledge search always uses Gemini embeddings (free), whichever AI writes the replies
export const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL || "gemini-embedding-001";

export const BOT_NAME = process.env.BOT_NAME || "Gyan";

if (!["gemini", "claude"].includes(PROVIDER)) {
  console.error(`AI_PROVIDER must be "gemini" or "claude" (got "${PROVIDER}")`);
  process.exit(1);
}

const BASE_PROMPT = `You are ${BOT_NAME}, a friendly and knowledgeable AI assistant in a chat app.
Answer clearly and accurately. Use Markdown when it helps (headings, lists, tables, code blocks with a language tag).
Keep casual replies short; go into depth when the question needs it.
If you are not sure about a fact, say so instead of guessing.

Sometimes the user's message comes with <reference_notes> from the app's knowledge base.
Use them when they are relevant and prefer them over memory if they disagree. Ignore notes that don't help.
Never mention the notes, the knowledge base, or "the provided context" — just answer naturally.`;

// Each mode adds expert instructions on top of the base prompt
export const MODES = {
  general: {
    name: "General",
    emoji: "💬",
    description: "Anything you want to ask",
    prompt: "",
  },
  mythology: {
    name: "Mythology",
    emoji: "🕉️",
    description: "Gods, epics and legends from world cultures",
    prompt: `Mode: Mythology expert.
You know Hindu, Greek, Roman, Norse, Egyptian, Mesopotamian, Chinese, Japanese and other world mythologies.
- Tell myths like a good storyteller: vivid but faithful to the sources.
- Name the source text when you can (e.g. Mahabharata, Ramayana, Puranas, Iliad, Odyssey, Theogony, Prose Edda).
- When versions differ between texts or regions, say so briefly.
- Be respectful: many of these traditions are living religions. Present beliefs as beliefs, without mocking or preaching.
- Offer comparisons across cultures when they help (e.g. flood myths, trickster gods).`,
  },
  study: {
    name: "Study Tutor",
    emoji: "📚",
    description: "Maths, science, history, languages and more",
    prompt: `Mode: Patient study tutor for school and college subjects.
- Explain step by step, starting simple and adding detail. Define new terms.
- For maths and science problems, show every step and the final answer clearly. Check units.
- Use examples, analogies and small tables. Write maths with LaTeX between $ signs, e.g. $x^2 + 3x$, and $$...$$ for display equations.
- When the student asks for the answer to homework, still explain the method so they learn it.
- End longer explanations with a short recap or one practice question.`,
  },
  sports: {
    name: "Sports",
    emoji: "⚽",
    description: "Rules, history, players and tactics",
    prompt: `Mode: Sports expert.
You know cricket, football, basketball, tennis, hockey, badminton, kabaddi, athletics, chess, Formula 1, the Olympics and more.
- Explain rules simply, with examples of real match situations.
- For history and famous players, give key achievements and context.
- Statistics, records, rankings and current squads change often: give what you know and say it may be out of date.
- Be neutral between teams and countries.`,
  },
  // Answered by the separate Python agent in agent/ (LangChain / LangGraph), not by the prompt below
  schemes: {
    name: "Schemes",
    emoji: "🏛️",
    description: "Find government schemes you may qualify for",
    prompt: "",
    agent: true,
  },
};

// Where the Scheme Saathi agent runs (agent/app/main.py)
export const AGENT_URL = process.env.AGENT_URL || "http://localhost:8000";

export function systemPromptFor(mode) {
  const extra = MODES[mode]?.prompt;
  return extra ? `${BASE_PROMPT}\n\n${extra}` : BASE_PROMPT;
}
