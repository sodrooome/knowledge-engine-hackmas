// Hover card for [n] citations: file, heading and lines, and a short excerpt.
// One shared popover (top layer), positioned next to the citation on hover or focus.
import { el } from "./dom.js";

const card = el("div", "cite-card");
card.popover = "manual";
card.id = "cite-card";
card.setAttribute("role", "tooltip");
document.body.append(card);

const excerpt = (text, max = 220) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
};

function show(button, source) {
  card.replaceChildren(
    el("span", "cite-card-n", `source ${source.n}`),
    el("strong", "cite-card-file", source.path.split("/").pop()),
    el(
      "span",
      "cite-card-where",
      `${source.heading || "(no heading)"} · L${source.startLine}–${source.endLine}`,
    ),
    el("p", "cite-card-text", excerpt(source.text)),
    el("span", "cite-card-hint", "click to open"),
  );
  if (!card.matches(":popover-open")) card.showPopover();

  // Above the citation if there's room, otherwise below; kept inside the viewport.
  const at = button.getBoundingClientRect();
  const { width, height } = card.getBoundingClientRect();
  const gap = 8;
  const left = Math.min(
    Math.max(gap, at.left + at.width / 2 - width / 2),
    innerWidth - width - gap,
  );
  const top =
    at.top - height - gap >= gap ? at.top - height - gap : at.bottom + gap;
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

function hide() {
  if (card.matches(":popover-open")) card.hidePopover();
}

/** Attach the hover card to a citation button. */
export function attachCiteCard(button, source) {
  button.setAttribute("aria-describedby", card.id);
  button.addEventListener("mouseenter", () => show(button, source));
  button.addEventListener("focus", () => show(button, source));
  button.addEventListener("mouseleave", hide);
  button.addEventListener("blur", hide);
  button.addEventListener("click", hide);
}

addEventListener("scroll", hide, true); // stale position once anything scrolls
