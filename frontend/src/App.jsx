import { useCallback, useEffect, useRef, useState } from "react";
import { api, streamReply } from "./api.js";
import Sidebar from "./components/Sidebar.jsx";
import MessageItem from "./components/MessageItem.jsx";
import Markdown from "./components/Markdown.jsx";
import Composer from "./components/Composer.jsx";
import KnowledgePanel from "./components/KnowledgePanel.jsx";
import { MenuIcon } from "./components/Icons.jsx";

// Starter questions for each mode: [title, subtitle, full prompt]
const SUGGESTIONS = {
  general: [
    ["Explain quantum computing", "in simple terms", "Explain quantum computing in simple terms"],
    ["Write a Python function", "to check palindromes", "Write a Python function that checks if a string is a palindrome"],
    ["Make a study plan", "to learn SQL in 3 days", "Give me a 3-day study plan to learn the basics of SQL"],
    ["Draft an email", "asking for a day off", "Help me write a polite email asking my manager for a day off"],
  ],
  mythology: [
    ["Tell me the story", "of the churning of the ocean", "Tell me the story of the Samudra Manthan, the churning of the ocean"],
    ["Compare Zeus and Indra", "as kings of the gods", "Compare Zeus and Indra as kings of the gods"],
    ["What is Ragnarok?", "in Norse mythology", "What happens at Ragnarok in Norse mythology?"],
    ["Explain the Bhagavad Gita", "in simple words", "Explain the main teachings of the Bhagavad Gita in simple words"],
  ],
  study: [
    ["Solve step by step", "x^2 − 5x + 6 = 0", "Solve x^2 - 5x + 6 = 0 step by step"],
    ["Explain photosynthesis", "with the equation", "Explain photosynthesis simply, with its chemical equation"],
    ["Newton's three laws", "with real-life examples", "Explain Newton's three laws of motion with real-life examples"],
    ["Fundamental Rights", "of the Indian Constitution", "What are the Fundamental Rights in the Indian Constitution?"],
  ],
  sports: [
    ["Explain the LBW rule", "in cricket", "Explain the LBW rule in cricket simply"],
    ["What is offside", "in football?", "What is the offside rule in football?"],
    ["India at the Olympics", "biggest moments", "What are India's biggest moments at the Olympics?"],
    ["How does tennis scoring work?", "love, deuce, tiebreak", "How does scoring work in tennis?"],
  ],
  schemes: [
    ["Pension for elders", "I am 62, living in a village", "I am 62 years old and live in a village. Which pension schemes can I get?"],
    ["Help for a farmer", "small land, low income", "I am a small farmer with 2 acres of land. Which government schemes can help me?"],
    ["Scholarship for my studies", "college student", "I am a college student from a low-income family. Which scholarships can I apply for?"],
    ["Loan to start a business", "woman entrepreneur", "I am a woman and want to start a small business. Which government loan schemes are there?"],
  ],
};

export default function App() {
  const [info, setInfo] = useState(null); // { provider, model, db }
  const [chats, setChats] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [effort, setEffort] = useState(() => localStorage.getItem("effort") || "medium");
  const [newMode, setNewMode] = useState("general"); // mode for the next new chat
  const [showKnowledge, setShowKnowledge] = useState(false);

  // The reply being generated
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // { text, thinking } while streaming
  const [error, setError] = useState(null); // { message, retry? }
  const controllerRef = useRef(null);
  const listRef = useRef(null);
  const currentIdRef = useRef(null);
  currentIdRef.current = currentId;

  // ---------- Loading ----------
  const loadChats = useCallback(async () => {
    try {
      setChats(await api.listChats());
    } catch (err) {
      setError({ message: err.message });
    }
  }, []);

  useEffect(() => {
    api.info().then(setInfo).catch(() => setInfo({ db: "offline" }));
    loadChats();
  }, [loadChats]);

  useEffect(() => localStorage.setItem("effort", effort), [effort]);

  // Keep the view scrolled to the bottom while a reply streams in
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
    if (nearBottom || !pending) el.scrollTop = el.scrollHeight;
  }, [messages, pending, error]);

  const currentChat = chats.find((c) => c._id === currentId);
  const modes = info?.modes ?? [];
  const botName = info?.name ?? "Chat";
  const activeMode = currentChat?.mode ?? newMode;
  const modeInfo = modes.find((m) => m.id === activeMode);
  useEffect(() => {
    document.title = currentChat?.title ?? botName;
  }, [currentChat, botName]);

  // ---------- Chat actions ----------
  const stop = () => controllerRef.current?.abort();

  const openChat = async (id) => {
    stop();
    setSidebarOpen(false);
    setError(null);
    setCurrentId(id);
    setMessages([]);
    try {
      const data = await api.getChat(id);
      if (currentIdRef.current === id) setMessages(data.messages);
    } catch (err) {
      setError({ message: err.message });
    }
  };

  const newChat = () => {
    stop();
    setSidebarOpen(false);
    setError(null);
    setCurrentId(null);
    setMessages([]);
  };

  const renameChat = async (id, title) => {
    try {
      const chat = await api.renameChat(id, title);
      setChats((cs) => cs.map((c) => (c._id === id ? chat : c)));
    } catch (err) {
      setError({ message: err.message });
    }
  };

  const deleteChat = async (id) => {
    if (!confirm("Delete this chat?")) return;
    try {
      await api.deleteChat(id);
      setChats((cs) => cs.filter((c) => c._id !== id));
      if (id === currentId) newChat();
    } catch (err) {
      setError({ message: err.message });
    }
  };

  // ---------- Sending and replies ----------
  const generate = async (chatId, regenerate = false) => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError(null);
    setPending({ text: "", thinking: false });
    if (regenerate) setMessages((ms) => (ms.at(-1)?.role === "assistant" ? ms.slice(0, -1) : ms));

    try {
      await streamReply(
        chatId,
        { effort, regenerate },
        {
          onThinking: () => setPending((p) => (p ? { ...p, thinking: true } : p)),
          onText: (piece) => setPending((p) => ({ text: (p?.text ?? "") + piece, thinking: false })),
          onDone: (message) => {
            if (currentIdRef.current === chatId) setMessages((ms) => [...ms, message]);
          },
        },
        controller.signal,
      );
    } catch (err) {
      if (err.name === "AbortError") {
        // The backend saves the partial reply; reload so it shows up
        setTimeout(() => {
          if (currentIdRef.current === chatId)
            api.getChat(chatId).then((d) => currentIdRef.current === chatId && setMessages(d.messages)).catch(() => {});
        }, 400);
      } else if (currentIdRef.current === chatId) {
        setError({ message: err.message, retry: () => generate(chatId) });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      setBusy(false);
      setPending(null);
      loadChats();
    }
  };

  const send = async (text, images = []) => {
    if (busy) return;
    setError(null);
    try {
      let chatId = currentId;
      if (!chatId) {
        const chat = await api.createChat(text || "Image", newMode);
        chatId = chat._id;
        setChats((cs) => [chat, ...cs]);
        setCurrentId(chatId);
        currentIdRef.current = chatId;
      }
      const message = await api.addMessage(chatId, text, images);
      setMessages((ms) => [...ms, message]);
      await generate(chatId);
    } catch (err) {
      setError({ message: err.message });
    }
  };

  // ---------- Render ----------
  const dbProblem =
    info?.db === "not configured"
      ? "No database is connected yet. Add your MONGODB_URI to backend/.env and restart the backend."
      : info?.db === "offline"
        ? "Can't reach the backend. Start it with `npm start` in the backend folder."
        : null;

  return (
    <div className="app">
      <Sidebar
        open={sidebarOpen}
        chats={chats}
        currentId={currentId}
        modes={modes}
        onKnowledge={() => {
          setShowKnowledge(true);
          setSidebarOpen(false);
        }}
        effort={effort}
        showEffort={info?.provider === "claude"}
        onEffort={setEffort}
        onNew={newChat}
        onOpen={openChat}
        onRename={renameChat}
        onDelete={deleteChat}
        onClose={() => setSidebarOpen(false)}
      />

      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setSidebarOpen(true)}>
            <MenuIcon />
          </button>
          <div className="title">{currentChat?.title ?? "New chat"}</div>
          {currentChat && modeInfo && <span className="mode-tag">{modeInfo.emoji} {modeInfo.name}</span>}
          {info?.model && (
            <span className="model-badge">
              {info.provider === "claude" ? "Claude" : "Gemini"} · {info.model}
            </span>
          )}
        </header>

        <section className="messages" ref={listRef}>
          {dbProblem && <div className="banner">{dbProblem}</div>}

          {!messages.length && !pending && (
            <div className="welcome">
              <h1>Namaste! I'm {botName} 🙏</h1>
              <p className="bot-intro">Ask me about mythology, your studies, sports — or anything else.</p>
              {modes.length > 0 && (
                <>
                  <div className="modes">
                    {modes.map((m) => (
                      <button
                        key={m.id}
                        className={"mode-chip" + (m.id === newMode ? " active" : "")}
                        onClick={() => setNewMode(m.id)}
                      >
                        {m.emoji} {m.name}
                      </button>
                    ))}
                  </div>
                  <p className="mode-desc">{modeInfo?.description}</p>
                </>
              )}
              <div className="suggestions">
                {(SUGGESTIONS[newMode] ?? SUGGESTIONS.general).map(([title, sub, prompt]) => (
                  <button key={prompt} onClick={() => send(prompt)}>
                    {title} <span>{sub}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <MessageItem
              key={m._id}
              message={m}
              isLast={i === messages.length - 1 && !pending}
              busy={busy}
              onRegenerate={() => generate(currentId, true)}
            />
          ))}

          {pending && (
            <div className="msg assistant">
              {pending.text ? (
                <Markdown text={pending.text} streaming />
              ) : (
                <div className="status">
                  <span className="dots"><span /><span /><span /></span>
                  {pending.thinking && " Thinking…"}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="msg assistant">
              <div className="error-box">
                <span>{error.message}</span>
                {error.retry && <button onClick={error.retry}>Retry</button>}
              </div>
            </div>
          )}
        </section>

        <Composer busy={busy} onSend={send} onStop={stop} placeholder={`Message ${botName}…`} />
      </main>

      {showKnowledge && <KnowledgePanel modes={modes} onClose={() => setShowKnowledge(false)} />}
    </div>
  );
}
