// Command palette (Ctrl/Cmd + K): run app actions, or type a question and press Enter to ask it.
// Actions reuse the page's own controls (clicking them), so behaviour stays in one place.
import { el } from "./dom.js";
import { currentMode, setMode } from "./theme.js";
import { cachedChats, toggleSidebar } from "./chats.js";

const dialog = document.getElementById("palette");
const input = document.getElementById("palette-input");
const list = document.getElementById("palette-list");
const question = document.getElementById("question");
const $ = (id) => document.getElementById(id);
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
let items = [];
let active = 0;

const mode = () =>
  document.querySelector('input[name="mode"]:checked')?.value ?? "default";

/** Commands available right now (some depend on the page state). */
function commands() {
  const cmds = [
    { label: "New chat", hint: "chat", run: () => (location.href = "/") },
    {
      label: "Show or hide chat history",
      hint: "sidebar",
      run: () => toggleSidebar(),
    },
    {
      label:
        mode() === "thinker"
          ? "Switch to Default mode"
          : "Switch to Thinker mode",
      hint: "mode",
      run: () =>
        document
          .querySelector(
            `input[name="mode"][value="${mode() === "thinker" ? "default" : "thinker"}"]`,
          )
          .click(),
    },
    { label: "Upload notes…", hint: ".md", run: () => $("files").click() },
    { label: "Open notes", hint: "notes", run: () => $("add-notes").click() },
    {
      label: "Open graph of the current passage",
      hint: "graph",
      when: () => document.querySelector(".graph-preview:not(:disabled)"),
      run: () => document.querySelector(".graph-preview").click(),
    },
    {
      label: "Show server status",
      hint: "status",
      run: () => {
        const panel = $("status-panel");
        if (!panel.matches(":popover-open")) panel.showPopover();
      },
    },
    ...[
      ["light", "Light mode"],
      ["dark", "Dark mode"],
      ["festive", "Festive mode 🎄"],
    ]
      .filter(([mode]) => mode !== currentMode())
      .map(([mode, label]) => ({
        label: `Switch to ${label}`,
        hint: "theme",
        run: () => setMode(mode),
      })),
    {
      label: "Edit profile",
      hint: "profile",
      run: () => (location.href = "/profile"),
    },
    {
      label: "Show usage",
      hint: "tokens, cost",
      run: () => (location.href = "/usage"),
    },
    {
      label: "Focus the question box",
      hint: "ask",
      run: () => question.focus(),
    },
  ];
  return cmds.filter((c) => !c.when || c.when());
}

function render() {
  const q = input.value.trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  items = commands().filter((c) =>
    words.every((w) => `${c.label} ${c.hint}`.toLowerCase().includes(w)),
  );
  // Typing also searches saved chats by title.
  if (words.length)
    items.push(
      ...cachedChats()
        .filter((c) => words.every((w) => c.title.toLowerCase().includes(w)))
        .slice(0, 6)
        .map((c) => ({
          label: c.title,
          hint: "open chat",
          run: () => (location.href = `/?chat=${c.id}`),
        })),
    );
  // Anything typed can also be asked as a question.
  if (q)
    items.push({
      label: `Ask: “${q}”`,
      hint: mode(),
      run: () => {
        question.value = q;
        question.dispatchEvent(new Event("input"));
        $("ask-form").requestSubmit();
      },
    });
  active = Math.min(active, Math.max(items.length - 1, 0));
  list.replaceChildren(
    ...items.map((item, i) => {
      const li = el("li", "palette-item");
      li.id = `palette-item-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === active));
      li.append(
        el("span", null, item.label),
        el("span", "palette-hint", item.hint),
      );
      li.addEventListener("mousemove", () => select(i));
      li.addEventListener("click", () => run(i));
      return li;
    }),
  );
  input.setAttribute(
    "aria-activedescendant",
    items.length ? `palette-item-${active}` : "",
  );
}

function select(i) {
  if (i === active) return;
  active = i;
  for (const [j, li] of [...list.children].entries())
    li.setAttribute("aria-selected", String(j === active));
  list.children[active]?.scrollIntoView({ block: "nearest" });
  input.setAttribute("aria-activedescendant", `palette-item-${active}`);
}

function run(i) {
  const item = items[i];
  if (!item) return;
  dialog.close();
  item.run();
}

export function openPalette() {
  if (dialog.open) return;
  input.value = "";
  active = 0;
  render();
  dialog.showModal();
  input.focus();
}

export function initPalette() {
  $("palette-key").textContent = isMac ? "⌘K" : "Ctrl K";
  $("palette-open").addEventListener("click", openPalette);
  addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      dialog.open ? dialog.close() : openPalette();
    }
  });
  input.addEventListener("input", () => {
    active = 0;
    render();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = items.length;
      if (n) select((active + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(active);
    }
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close(); // backdrop
  });
}
