// Question box, streamed answers, agent search steps, clickable citations, and the Stop button.
import { ask, getSuggestions } from "./api.js";
import { attachCiteCard } from "./citecard.js";
import { el } from "./dom.js";
import { renderMarkdown } from "./markdown.js";
import { showPassage } from "./passage.js";

const log = document.getElementById("log");
const form = document.getElementById("ask-form");
const input = document.getElementById("question");
const sendButton = form.querySelector(".ask");

const history = []; // [{role, content}], user/assistant pairs
let busy = false;
let controller = null; // aborts the in-flight answer

const scrollToEnd = () => (log.scrollTop = log.scrollHeight);

/** While answering, the send button becomes a Stop button; otherwise it needs a question. */
function syncSend() {
  sendButton.dataset.busy = busy;
  sendButton.disabled = !busy && input.value.trim() === "";
  const label = busy ? "Stop" : "Send";
  sendButton.setAttribute("aria-label", label);
  sendButton.title = label;
}

/** Render the answer's Markdown; [n] becomes a button that opens source n. */
function renderAnswer(node, text, sources, sourcesBox) {
  const cite = (n) => {
    const source = sources.find((s) => s.n === n);
    if (!source) return null;
    const button = el("button", "cite", `[${n}]`);
    button.type = "button";
    button.setAttribute("aria-label", `Source ${n}: ${source.path}`);
    attachCiteCard(button, source);
    button.onclick = () =>
      showPassage(source, sourcesBox.querySelector(`[data-n="${n}"]`));
    return button;
  };
  node.replaceChildren(renderMarkdown(text, cite));
}

const fileName = (path) => path.split("/").pop();

/** Append rows to the answer's "Sources" block (created on first use). */
function addSources(box, newSources) {
  if (!newSources.length) return;
  let list = box.querySelector(".source-list");
  if (!list) {
    list = el("ol", "source-list");
    box.append(el("div", "sources-label", "Sources"), list);
  }
  for (const source of newSources) {
    const row = el("button", "source");
    row.type = "button";
    row.dataset.n = source.n;
    row.title = source.path;
    row.setAttribute("aria-pressed", "false");
    row.append(
      el("span", "source-n", String(source.n)),
      el("span", "source-file", fileName(source.path)),
      el(
        "span",
        "source-where",
        `${source.heading || "(no heading)"} · L${source.startLine}–${source.endLine}`,
      ),
    );
    row.onclick = () => showPassage(source, row);
    const li = el("li");
    li.append(row);
    list.append(li);
  }
}

/** After the answer finishes, fade sources it never cited. */
function markUncited(box, text) {
  const cited = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => m[1]));
  for (const row of box.querySelectorAll(".source"))
    row.classList.toggle("uncited", !cited.has(row.dataset.n));
}

async function submit(question) {
  busy = true;
  controller = new AbortController();
  syncSend();
  document.querySelector(".intro")?.remove();

  log.append(el("div", "q", question));
  const answer = el("div", "a");
  const status = el("div", "status", "Searching your notes…");
  const steps = el("ol", "steps"); // the agent's extra searches
  const textNode = el("div", "text");
  const sourcesBox = el("div", "sources");
  answer.append(status, steps, textNode, sourcesBox);
  log.append(answer);
  scrollToEnd();

  history.push({ role: "user", content: question });
  let text = "";
  const sources = [];
  try {
    await ask(
      history,
      (event) => {
        if (event.type === "sources") {
          sources.push(...event.sources);
          addSources(sourcesBox, event.sources);
          if (!text)
            status.textContent = sources.length
              ? "Thinking…"
              : "No matching notes yet, thinking…";
        } else if (event.type === "search") {
          steps.append(el("li", null, `Searched for “${event.query}”`));
          status.textContent = "Searching your notes again…";
          answer.prepend(status); // status may have been removed by earlier text
          scrollToEnd();
        } else if (event.type === "text") {
          status.remove();
          text += event.text;
          renderAnswer(textNode, text, sources, sourcesBox);
          scrollToEnd();
        } else if (event.type === "error") {
          answer.append(el("div", "err", event.message));
        }
      },
      controller.signal,
    );
  } catch (err) {
    if (err.name === "AbortError")
      answer.append(el("div", "stopped", "Stopped."));
    else answer.append(el("div", "err", String(err.message || err)));
  }
  status.remove();
  if (text) markUncited(sourcesBox, text);
  if (text) history.push({ role: "assistant", content: text });
  else history.pop(); // keep user/assistant turns paired

  busy = false;
  controller = null;
  syncSend();
  input.focus();
}

/** Replace the example stickers with questions built from your newest notes (if any). */
export async function loadSuggestions() {
  const box = document.querySelector(".examples");
  if (!box) return;
  let questions;
  try {
    ({ questions } = await getSuggestions());
  } catch {
    return; // keep the built-in examples
  }
  if (!questions.length) return;
  box.replaceChildren(
    ...questions.map((q) => {
      const sticker = el("button", "sticker", q);
      sticker.type = "button";
      return sticker;
    }),
  );
}

export function initChat() {
  input.addEventListener("input", syncSend);
  // Example-question stickers fill the question box (delegated: stickers get replaced).
  document.querySelector(".examples")?.addEventListener("click", (e) => {
    const sticker = e.target.closest(".sticker");
    if (!sticker) return;
    input.value = sticker.textContent.trim();
    syncSend();
    input.focus();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!busy) form.requestSubmit(); // Enter never stops an answer
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (busy) {
      controller?.abort(); // the button is "Stop" while answering
      return;
    }
    const question = input.value.trim();
    if (!question) return;
    input.value = "";
    submit(question);
  });
  syncSend();
  loadSuggestions();
}
