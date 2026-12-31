// Chat history sidebar: saved chats grouped by day, with rename and delete.
// Opening a chat is a plain link (/?chat=<id>); the chat view restores it on load.
import { deleteChat, getProfile, listChats, renameChat } from "./api.js";
import { renderAvatar } from "./avatar.js";
import { confirmDialog } from "./confirm.js";
import { el } from "./dom.js";
import { toast } from "./toast.js";

const root = document.documentElement;
const sidebar = document.getElementById("chat-sidebar");
const list = document.getElementById("chat-list");
const toggle = document.getElementById("sidebar-toggle");
const narrow = matchMedia("(max-width: 860px)");
const currentId = () => new URLSearchParams(location.search).get("chat");
let chats = [];

/** Chats from the last load, for the command palette's search. */
export const cachedChats = () => chats;

const DAY = 86_400_000;
function group(iso) {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const t = Date.parse(iso);
  if (t >= startOfToday) return "Today";
  if (t >= startOfToday - DAY) return "Yesterday";
  if (t >= startOfToday - 7 * DAY) return "Previous 7 days";
  return "Older";
}

const iconButton = (tip, label, path) => {
  const button = el("button", "chat-action");
  button.type = "button";
  button.dataset.tip = tip;
  button.dataset.tipSide = "right";
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  return button;
};

function item(chat) {
  const li = el("li", "chat-item");
  const link = el("a", "chat-link", chat.title);
  link.href = `/?chat=${chat.id}`;
  link.dataset.tip = chat.title;
  link.dataset.tipSide = "right";
  link.toggleAttribute("data-tip-if-cut", true); // only when the title shows "…"
  if (chat.id === currentId()) link.setAttribute("aria-current", "page");

  const rename = iconButton(
    "Rename",
    `Rename “${chat.title}”`,
    "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z",
  );
  const remove = iconButton(
    "Delete",
    `Delete “${chat.title}”`,
    "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
  );
  rename.onclick = () => startRename(li, link, chat);
  remove.onclick = async () => {
    const ok = await confirmDialog({
      heading: "Delete this chat?",
      message: `“${chat.title}” will be removed from your history. This can't be undone.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    try {
      await deleteChat(chat.id);
    } catch (err) {
      return toast(`Couldn't delete the chat: ${err.message}`, { error: true });
    }
    if (chat.id === currentId()) location.href = "/";
    else refreshChats();
  };
  li.append(link, rename, remove);
  return li;
}

/**
 * Swap the title for a text field: Enter saves, Escape or leaving the field cancels.
 * An empty title isn't saved: the field shows an error and stays open.
 */
function startRename(li, link, chat) {
  const field = el("input", "chat-rename");
  field.value = chat.title;
  field.maxLength = 120;
  field.required = true;
  field.setAttribute("aria-label", "Chat title");
  const error = el("span", "field-error", "Give the chat a title.");
  error.id = `chat-title-error-${chat.id}`;
  error.hidden = true;
  field.setAttribute("aria-describedby", error.id);
  const box = el("div", "chat-rename-box");
  box.append(field, error);
  li.replaceChildren(box);
  field.focus();
  field.select();
  const showError = (show) => {
    error.hidden = !show;
    field.setAttribute("aria-invalid", String(show));
  };
  field.addEventListener("input", () => {
    if (!error.hidden && field.value.trim()) showError(false);
  });
  let done = false;
  const finish = async (save) => {
    if (done) return;
    const title = field.value.trim();
    if (save && !title) return showError(true);
    done = true;
    if (save && title !== chat.title) {
      try {
        await renameChat(chat.id, title);
        if (chat.id === currentId())
          document.title = `${title} · knowledge.engine`;
      } catch (err) {
        toast(`Couldn't rename the chat: ${err.message}`, { error: true });
      }
    }
    refreshChats();
  };
  field.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  });
  field.addEventListener("blur", () => finish(false));
}

export async function refreshChats() {
  try {
    ({ chats } = await listChats());
  } catch {
    return; // keep what's shown
  }
  if (!chats.length) {
    list.replaceChildren(
      el("p", "chat-empty", "Your chats will show up here."),
    );
    return;
  }
  const groups = new Map();
  for (const chat of chats) {
    const name = group(chat.updated);
    if (!groups.has(name)) groups.set(name, el("ol", "chat-group"));
    groups.get(name).append(item(chat));
  }
  list.replaceChildren(
    ...[...groups].flatMap(([name, ol]) => [
      el("div", "chat-group-label", name),
      ol,
    ]),
  );
}

/** Wide screens: show or hide the column (remembered). Narrow screens: open or close the drawer. */
export function toggleSidebar(open) {
  if (narrow.matches) {
    root.classList.toggle("chats-open", open);
  } else {
    const force = open === undefined ? undefined : !open; // undefined = flip
    const hidden = root.classList.toggle("chats-hidden", force);
    localStorage.setItem("chats", hidden ? "hidden" : "shown");
  }
  syncToggle();
}

function syncToggle() {
  const open = narrow.matches
    ? root.classList.contains("chats-open")
    : !root.classList.contains("chats-hidden");
  toggle.setAttribute("aria-expanded", String(open));
}

/** Show the profile's avatar and name on the sidebar's account button (also after a save). */
export function renderAccount(p) {
  renderAvatar(document.getElementById("nav-avatar"), p);
  document.getElementById("account-name").textContent =
    p.name || "Your profile";
}

/** Sidebar bottom: avatar and name, opening a menu with Profile and Usage. */
function initAccount() {
  getProfile()
    .then(renderAccount)
    .catch(() => {});
  const menu = document.getElementById("account-menu");
  for (const link of menu.querySelectorAll("a"))
    if (link.pathname === location.pathname)
      link.setAttribute("aria-current", "page");
  // The menu opens just above its button.
  menu.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    const r = document.getElementById("account-btn").getBoundingClientRect();
    menu.style.left = `${r.left}px`;
    menu.style.bottom = `${innerHeight - r.top + 6}px`;
    menu.style.width = `${r.width}px`;
  });
}

/** The chat sidebar, on the chat page and on the profile and usage pages. */
export function initChats() {
  initAccount();
  toggle.addEventListener("click", () => toggleSidebar());
  narrow.addEventListener("change", syncToggle);
  // The drawer closes on a click outside it, or Escape.
  document.addEventListener("click", (e) => {
    if (
      root.classList.contains("chats-open") &&
      !sidebar.contains(e.target) &&
      !toggle.contains(e.target)
    )
      toggleSidebar(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && root.classList.contains("chats-open"))
      toggleSidebar(false);
  });
  document.addEventListener("answer-finished", refreshChats);
  syncToggle();
  refreshChats();
}
