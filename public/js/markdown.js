// Minimal Markdown renderer for Claude's answers. Builds DOM nodes directly (never innerHTML),
// so model output can't inject HTML. Handles what answers actually use:
//   blocks: paragraphs, # headings, - / 1. lists (nested by indent), > quotes, ``` code, ---,
//           and | tables | (GitHub style, with :--: alignment)
//   inline: **bold**, *italic*, `code`, [text](https://…), and [n] citations via a callback.
// It re-renders the whole text on every streamed chunk, so unclosed syntax just shows as text
// until it closes.
// ponytail: subset only (no images, no nested blocks in table cells); swap in a full parser if needed.
import { el } from "./dom.js";

const FENCE = /^\s*```/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
// Table separator row, e.g. |---|:---:|--:|
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** A table starts at a row containing "|" followed by a separator row. */
export const isTableStart = (lines, i) =>
  lines[i].includes("|") &&
  i + 1 < lines.length &&
  lines[i + 1].includes("-") &&
  TABLE_SEP.test(lines[i + 1]);

/** "| a | b |" -> ["a", "b"]; "\|" stays a literal pipe. */
export const tableCells = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));

const indentOf = (line) => line.match(/^\s*/)[0].length;
const isBlockStart = (line) =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  RULE.test(line) ||
  QUOTE.test(line) ||
  LIST_ITEM.test(line);

/**
 * @param {string} text Markdown
 * @param {(n: number) => Node | null} cite returns a node for citation [n], or null to keep it as text
 * @returns {DocumentFragment}
 */
export function renderMarkdown(text, cite) {
  const out = document.createDocumentFragment();
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i++;
    } else if (FENCE.test(line)) {
      const code = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
      i++; // closing fence (absent while streaming)
      const pre = el("pre");
      pre.append(el("code", null, code.join("\n")));
      out.append(pre);
    } else if (HEADING.test(line)) {
      const [, hashes, content] = line.match(HEADING);
      // Answers sit under the page's own headings, so start at h3.
      const heading = el(`h${Math.min(hashes.length + 2, 6)}`);
      heading.append(inline(content, cite));
      out.append(heading);
      i++;
    } else if (RULE.test(line)) {
      out.append(el("hr"));
      i++;
    } else if (QUOTE.test(line)) {
      const quoted = [];
      while (i < lines.length && QUOTE.test(lines[i]))
        quoted.push(lines[i++].match(QUOTE)[1]);
      const quote = el("blockquote");
      quote.append(renderMarkdown(quoted.join("\n"), cite));
      out.append(quote);
    } else if (isTableStart(lines, i)) {
      i = renderTable(lines, i, out, cite);
    } else if (LIST_ITEM.test(line)) {
      i = renderList(lines, i, out, cite);
    } else {
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !isBlockStart(lines[i]) &&
        !isTableStart(lines, i)
      )
        para.push(lines[i++].trim());
      const p = el("p");
      p.append(inline(para.join("\n"), cite));
      out.append(p);
    }
  }
  return out;
}

/** Render the table starting at lines[start]; returns the index after it. */
function renderTable(lines, start, out, cite) {
  const header = tableCells(lines[start]);
  const align = tableCells(lines[start + 1]).map((c) =>
    c.startsWith(":") && c.endsWith(":")
      ? "center"
      : c.endsWith(":")
        ? "right"
        : null,
  );
  const row = (cells, tag) => {
    const tr = el("tr");
    header.forEach((_, col) => {
      const cell = el(tag);
      if (align[col]) cell.style.textAlign = align[col];
      cell.append(inline(cells[col] ?? "", cite));
      tr.append(cell);
    });
    return tr;
  };

  const thead = el("thead");
  thead.append(row(header, "th"));
  const tbody = el("tbody");
  let i = start + 2;
  while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|"))
    tbody.append(row(tableCells(lines[i++]), "td"));

  const table = el("table");
  table.append(thead, tbody);
  const wrap = el("div", "table-wrap"); // scrolls sideways on narrow screens
  wrap.append(table);
  out.append(wrap);
  return i;
}

/** Render the list starting at lines[start]; returns the index after it. */
function renderList(lines, start, out, cite) {
  const base = indentOf(lines[start]);
  const ordered = /\d/.test(lines[start].match(LIST_ITEM)[2]);
  const list = el(ordered ? "ol" : "ul");
  if (ordered) list.start = parseInt(lines[start].match(LIST_ITEM)[2], 10);
  const items = []; // { text: string[], children: string[] }
  let i = start;

  while (i < lines.length) {
    const line = lines[i];
    const item = line.match(LIST_ITEM);
    if (line.trim() === "") {
      // A blank line ends the list unless more items (or nested lines) follow.
      const next = lines.slice(i + 1).find((l) => l.trim() !== "");
      if (next && LIST_ITEM.test(next) && indentOf(next) >= base) {
        i++;
        continue;
      }
      break;
    }
    if (item && indentOf(line) === base) {
      items.push({ text: [item[3]], children: [] });
    } else if (items.length && indentOf(line) > base) {
      items.at(-1).children.push(line.slice(base + 2));
    } else if (items.length && !isBlockStart(line)) {
      items.at(-1).text.push(line.trim()); // lazy continuation
    } else {
      break;
    }
    i++;
  }

  for (const { text, children } of items) {
    const li = el("li");
    li.append(inline(text.join("\n"), cite));
    if (children.length) li.append(renderMarkdown(children.join("\n"), cite));
    list.append(li);
  }
  out.append(list);
  return i;
}

// One pass over inline syntax; the first alternative that matches wins.
const INLINE =
  /(`+)([^`]+?)\1|\*\*(.+?)\*\*|__(.+?)__|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\*)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)|\[(\d+)\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

function inline(text, cite) {
  const out = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    appendText(out, text.slice(last, m.index));
    last = m.index + m[0].length;
    const [, , code, bold, bold2, em, em2, n, linkText, href] = m;
    if (code !== undefined) {
      out.append(el("code", null, code));
    } else if (bold !== undefined || bold2 !== undefined) {
      const strong = el("strong");
      strong.append(inline(bold ?? bold2, cite));
      out.append(strong);
    } else if (em !== undefined || em2 !== undefined) {
      const italic = el("em");
      italic.append(inline(em ?? em2, cite));
      out.append(italic);
    } else if (n !== undefined) {
      out.append(cite(Number(n)) ?? m[0]);
    } else {
      const a = el("a", null, linkText);
      a.href = href; // regex only allows http(s)
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      out.append(a);
    }
  }
  appendText(out, text.slice(last));
  return out;
}

/** Text with single newlines kept as line breaks. */
function appendText(parent, text) {
  text.split("\n").forEach((part, i) => {
    if (i) parent.append(el("br"));
    if (part) parent.append(part);
  });
}
