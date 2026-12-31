// Question box, streamed answers, agent search steps, clickable citations, and the Stop button.
import { ask, getChat, getSuggestions } from "./api.js";
import { attachCiteCard } from "./citecard.js";
import { el } from "./dom.js";
import { renderMarkdown } from "./markdown.js";
import { showPassage } from "./passage.js";
import { toast } from "./toast.js";

const log = document.getElementById("log");
const form = document.getElementById("ask-form");
const input = document.getElementById("question");
const sendButton = form.querySelector(".ask");

const history = []; // [{role, content}], user/assistant pairs
// The saved chat this page shows (?chat=<id>); null until the first answer of a new chat.
let chatId = new URLSearchParams(location.search).get("chat");
const MAX_HISTORY = 29; // messages sent per question: the last 14 turns + the new question
let busy = false;
let controller = null; // aborts the in-flight answer

const scrollToEnd = () => (log.scrollTop = log.scrollHeight);

/** While answering, the send button becomes a Stop button; otherwise it needs a question. */
function syncSend() {
  sendButton.dataset.busy = busy;
  sendButton.disabled = !busy && input.value.trim() === "";
  const label = busy ? "Stop" : "Send";
  sendButton.setAttribute("aria-label", label);
  sendButton.dataset.tip = label;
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
    const label = el("div", "sources-label", "Sources");
    label.append(el("span", "sources-hint", "Sorted by information proximity"));
    box.append(label, list);
  }
  for (const source of newSources) {
    const row = el("button", "source");
    row.type = "button";
    row.dataset.n = source.n;
    row.dataset.tip = source.path;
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
    li.dataset.distance = source.distance ?? Infinity; // whole notes read by Claude go last
    li.append(row);
    list.append(li);
  }
}

/** Closest matches first; the [n] numbers stay as cited. Stable, so ties keep their order. */
function sortSources(box) {
  const list = box.querySelector(".source-list");
  if (!list) return;
  const rows = [...list.children].sort(
    (a, b) => Number(a.dataset.distance) - Number(b.dataset.distance),
  );
  list.append(...rows);
}

/** After the answer finishes, fade sources it never cited. */
function markUncited(box, text) {
  const cited = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => m[1]));
  for (const row of box.querySelectorAll(".source"))
    row.classList.toggle("uncited", !cited.has(row.dataset.n));
}

// Answer mode: "default" (quick) or "thinker" (thinks longer, reads notes, may ask back). Remembered.
const MODE_HINTS = {
  default: "Quick answer from your notes",
  thinker: "Thinks longer, reads whole notes, may ask you back",
};
const modeInputs = form.querySelectorAll('input[name="mode"]');
const modeHint = document.getElementById("mode-hint");
const currentMode = () =>
  form.querySelector('input[name="mode"]:checked').value;
function syncMode() {
  modeHint.textContent = MODE_HINTS[currentMode()];
  localStorage.setItem("mode", currentMode());
}

/** Thinker asked a clarifying question: show it with one button per option. */
function renderClarify(answer, { question, options }) {
  const box = el("div", "clarify");
  box.append(el("div", "clarify-label", "Question for you"));
  const q = el("div", "clarify-q");
  q.append(renderMarkdown(question, () => null));
  const choices = el("div", "clarify-options");
  for (const option of options) {
    const button = el("button", "sticker", option);
    button.type = "button";
    button.onclick = () => {
      if (busy) return;
      button.setAttribute("aria-pressed", "true");
      submit(option);
    };
    choices.append(button);
  }
  const other = el("button", "clarify-other", "Something else…");
  other.type = "button";
  other.onclick = () => input.focus();
  choices.append(other);
  box.append(q, choices);
  answer.append(box);
}

/** The question bubble and an empty answer block, appended to the log. */
function addTurn(question, mode) {
  document.querySelector(".intro")?.remove();
  const q = el("div", "q", question);
  if (mode === "thinker") q.append(el("span", "q-mode", "thinker"));
  const answer = el("div", "a");
  const status = el(
    "div",
    "status",
    mode === "thinker" ? "Thinking it through…" : "Searching your notes…",
  );
  const thinking = el("details", "thinking"); // Thinker's reasoning summaries
  const thinkingText = el("div", "thinking-text");
  thinking.append(el("summary", null, "Thinking"), thinkingText);
  thinking.hidden = true;
  const steps = el("ol", "steps"); // the agent's searches and note reads
  const textNode = el("div", "text");
  const sourcesBox = el("div", "sources");
  answer.append(status, thinking, steps, textNode, sourcesBox);
  log.append(q, answer);
  const addStep = (step) => {
    steps.append(
      el(
        "li",
        null,
        step.type === "search"
          ? `Searched for “${step.query}”`
          : `Read ${fileName(step.path)}`,
      ),
    );
  };
  return {
    answer,
    status,
    thinking,
    thinkingText,
    addStep,
    textNode,
    sourcesBox,
  };
}

/** What the assistant said, as sent back to Claude: the answer plus any clarifying question. */
const assistantContent = (text, clarify) =>
  [
    text,
    clarify &&
      `${clarify.question}\n${clarify.options.map((o) => `- ${o}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");

/** Show a saved chat (from ?chat=<id>) and continue it. */
async function restoreChat(id) {
  let chat;
  try {
    chat = await getChat(id);
  } catch (err) {
    toast(`Couldn't open that chat: ${err.message}`, { error: true });
    chatId = null;
    window.history.replaceState(null, "", "/");
    return;
  }
  document.title = `${chat.title} · knowledge.engine`;
  chat.turns.forEach((turn, i) => {
    const view = addTurn(turn.question, turn.mode);
    view.status.remove();
    turn.steps.forEach(view.addStep);
    addSources(view.sourcesBox, turn.sources);
    sortSources(view.sourcesBox);
    if (turn.answer) {
      renderAnswer(view.textNode, turn.answer, turn.sources, view.sourcesBox);
      markUncited(view.sourcesBox, turn.answer);
    }
    if (turn.clarify) {
      renderClarify(view.answer, turn.clarify);
      // only the last turn's question can still be answered
      if (i < chat.turns.length - 1)
        for (const b of view.answer.querySelectorAll(".clarify button"))
          b.disabled = true;
    }
    history.push(
      { role: "user", content: turn.question },
      {
        role: "assistant",
        content: assistantContent(turn.answer, turn.clarify),
      },
    );
  });
  scrollToEnd();
}

async function submit(question) {
  busy = true;
  controller = new AbortController();
  syncSend();
  // Older clarifying questions can't be answered once the conversation moves on.
  for (const b of log.querySelectorAll(".clarify button")) b.disabled = true;

  const mode = currentMode();
  const {
    answer,
    status,
    thinking,
    thinkingText,
    addStep,
    textNode,
    sourcesBox,
  } = addTurn(question, mode);
  // Sources stay hidden while the answer streams (citations already work), then show at the end.
  sourcesBox.hidden = true;
  scrollToEnd();

  history.push({ role: "user", content: question });
  let text = "";
  let clarify = null;
  const sources = [];
  try {
    await ask(
      history.slice(-MAX_HISTORY),
      mode,
      chatId,
      (event) => {
        if (event.type === "chat") {
          if (event.id !== chatId) {
            chatId = event.id; // a new chat: keep its address, so a reload reopens it
            window.history.replaceState(null, "", `/?chat=${chatId}`);
          }
        } else if (event.type === "sources") {
          sources.push(...event.sources);
          addSources(sourcesBox, event.sources);
          if (!text)
            status.textContent = sources.length
              ? "Thinking…"
              : "No matching notes yet, thinking…";
        } else if (event.type === "search" || event.type === "read") {
          addStep(event);
          answer.prepend(status); // status may have been removed by earlier text
          status.textContent =
            event.type === "search"
              ? "Searching your notes again…"
              : "Reading…";
          scrollToEnd();
        } else if (event.type === "thinking") {
          thinking.hidden = false;
          thinkingText.textContent += event.text;
          scrollToEnd();
        } else if (event.type === "clarify") {
          clarify = event;
          status.remove();
          renderClarify(answer, event);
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
  sortSources(sourcesBox);
  sourcesBox.hidden = false; // also after Stop or an error, to show what was found
  sourcesBox.classList.add("revealed");
  scrollToEnd();
  // A clarifying question is the assistant's turn; the user's pick becomes the next question.
  const reply = assistantContent(text, clarify);
  if (reply) history.push({ role: "assistant", content: reply });
  else history.pop(); // keep user/assistant turns paired

  document.dispatchEvent(new CustomEvent("answer-finished"));
  busy = false;
  controller = null;
  syncSend();
  input.focus();
}

/** Show example questions built from your newest notes; none while the vault is empty. */
export async function loadSuggestions() {
  const box = document.querySelector(".examples");
  if (!box) return;
  let questions = [];
  try {
    ({ questions } = await getSuggestions());
  } catch {
    // no suggestions: leave the stickers hidden
  }
  box.hidden = !questions.length;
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
  const saved = localStorage.getItem("mode");
  for (const radio of modeInputs) {
    if (radio.value === saved) radio.checked = true;
    radio.addEventListener("change", syncMode);
  }
  syncMode();
  syncSend();
  if (chatId) restoreChat(chatId);
  else loadSuggestions();
}
