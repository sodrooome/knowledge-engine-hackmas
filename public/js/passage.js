// The right-hand panel: shows a cited passage or a whole uploaded note.
// It stays hidden until the first one is opened.
import { el } from "./dom.js";
import { graphPreview } from "./graph.js";

const panel = document.getElementById("passage");

function show(label, title, meta, text) {
  panel.replaceChildren(
    el("div", "label", label),
    el("div", "path", title),
    el("div", "meta", meta),
    graphPreview(title), // title is the vault-relative path
    el("pre", null, text),
  );
  panel.hidden = false; // first citation opened: the panel appears
  panel.scrollTop = 0;
}

export function showPassage(source, row) {
  show(
    "source passage",
    source.path,
    `${source.heading || "(no heading)"} · lines ${source.startLine}–${source.endLine}`,
    source.text,
  );
  document
    .querySelectorAll(".source[aria-pressed=true]")
    .forEach((b) => b.setAttribute("aria-pressed", "false"));
  row?.setAttribute("aria-pressed", "true");
}

export function showNote(note) {
  show("uploaded note", `uploads/${note.name}`, "full note", note.content);
}
