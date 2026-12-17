import { useEffect, useMemo, useRef } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import markedKatex from "marked-katex-extension";
import "katex/dist/katex.min.css";

marked.setOptions({ gfm: true, breaks: true });
// Render maths written as $...$ or $$...$$
marked.use(markedKatex({ throwOnError: false, nonStandard: true }));

// Renders Markdown safely and adds a header with a "Copy code" button to code blocks
export default function Markdown({ text, streaming }) {
  const ref = useRef(null);
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text ?? ""), { USE_PROFILES: { html: true, mathMl: true } }), [text]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.querySelectorAll("a").forEach((a) => {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    });
    el.querySelectorAll("pre > code").forEach((code) => {
      const pre = code.parentElement;
      if (pre.parentElement.classList.contains("code-block")) return;
      const lang = (code.className.match(/language-([\w+#-]+)/) || [])[1] || "";
      const wrap = document.createElement("div");
      wrap.className = "code-block";
      const head = document.createElement("div");
      head.className = "code-head";
      const label = document.createElement("span");
      label.textContent = lang || "code";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Copy code";
      btn.onclick = async () => {
        await navigator.clipboard.writeText(code.textContent);
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = "Copy code"), 1200);
      };
      head.append(label, btn);
      pre.replaceWith(wrap);
      wrap.append(head, pre);
      if (lang && hljs.getLanguage(lang)) hljs.highlightElement(code);
      else code.classList.add("hljs");
    });
  }, [html]);

  return (
    <div
      ref={ref}
      className={"content" + (streaming ? " cursor" : "")}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
