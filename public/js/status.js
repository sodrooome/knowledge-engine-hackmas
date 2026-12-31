// Header status pill: "● Sprite · host" with a panel of server health (no content, just timings).
import { getHealth } from "./api.js";
import { el } from "./dom.js";

const pill = document.getElementById("sprite-status");
const label = document.getElementById("sprite-label");
const panel = document.getElementById("status-panel");

const ago = (iso) => {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
};
const duration = (s) =>
  s < 3600
    ? `${Math.round(s / 60)} min`
    : s < 86400
      ? `${(s / 3600).toFixed(1)} h`
      : `${(s / 86400).toFixed(1)} days`;
const ms = (v) =>
  v == null ? "—" : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`;

function render(h) {
  const last = h.answers.last;
  // ok = no answers yet or the last one worked; warn = the last answer failed
  pill.dataset.state = last && !last.ok ? "warn" : "ok";
  label.textContent = h.onSprite ? `Sprite · ${h.host}` : "Local";
  pill.dataset.tip = h.onSprite
    ? `Running on a Fly.io Sprite (${h.host})`
    : "Running locally";

  document.getElementById("status-title").textContent = h.onSprite
    ? "Running on a Fly.io Sprite"
    : "Running locally";
  document.getElementById("status-sub").textContent = h.host;
  const rows = [
    ["Claude", `${h.claude.model} · via ${h.claude.via}`],
    [
      "Embeddings",
      `${h.embedding.model ?? "—"} · ${h.embedding.ownKey ? "your key" : "server's key"}`,
    ],
    [
      "Index",
      h.index.chunks == null
        ? "not ready"
        : `${h.index.chunks.toLocaleString()} chunks`,
    ],
    ["Uptime", duration(h.uptimeS)],
    [
      "Answers",
      h.answers.count
        ? `${h.answers.count} recent${h.answers.failed ? ` · ${h.answers.failed} failed` : ""}`
        : "none yet",
    ],
    [
      "Median time",
      `${ms(h.answers.medianMs)} · first token ${ms(h.answers.medianFirstTokenMs)}`,
    ],
    [
      "Last answer",
      last
        ? `${last.ok ? "ok" : `failed (${last.error})`} · ${ago(last.at)}`
        : "—",
    ],
    ["Node", h.node],
  ];
  document
    .getElementById("status-list")
    .replaceChildren(
      ...rows.flatMap(([k, v]) => [el("dt", null, k), el("dd", null, v)]),
    );
}

async function refresh() {
  try {
    render(await getHealth());
  } catch {
    pill.dataset.state = "down";
    label.textContent = "offline";
  }
}

export function initStatus() {
  refresh();
  setInterval(refresh, 60_000);
  panel.addEventListener("toggle", (e) => {
    if (e.newState === "open") refresh();
  });
  document.addEventListener("answer-finished", refresh);
}
