// One tooltip for the whole app, in the page's style (the browser's title tooltips look foreign).
// Any element with data-tip gets it on hover, and on keyboard focus. Options:
//   data-tip-side="right"  beside the element instead of below it (the chat sidebar)
//   data-tip-if-cut        only when the element's text is cut off with "…"
// It's visual only: elements keep their aria-label for screen readers.
import { el } from "./dom.js";

const tip = el("div", "ui-tip");
tip.setAttribute("role", "tooltip");
tip.hidden = true;
document.body.append(tip);

function show(target) {
  if (
    target.hasAttribute("data-tip-if-cut") &&
    target.scrollWidth <= target.clientWidth
  )
    return hide();
  // a modal dialog sits in the top layer, above anything in <body>: show the tip inside it
  const layer = target.closest("dialog[open]") ?? document.body;
  if (tip.parentNode !== layer) layer.append(tip);
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const r = target.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = tip;
  let left;
  let top;
  if (target.dataset.tipSide === "right") {
    left = r.right + 8;
    top = r.top + r.height / 2 - h / 2;
  } else {
    left = r.left + r.width / 2 - w / 2;
    top = r.bottom + 8;
    if (top + h > innerHeight - 8) top = r.top - h - 8; // no room below: go above
  }
  tip.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
  tip.style.top = `${Math.max(8, top)}px`;
}
const hide = () => (tip.hidden = true);

document.addEventListener("pointerover", (e) => {
  const target = e.target.closest?.("[data-tip]");
  if (target) show(target);
  else hide();
});
document.addEventListener("focusin", (e) => {
  const target = e.target.closest?.("[data-tip]");
  if (target?.matches(":focus-visible")) show(target);
});
document.addEventListener("focusout", hide);
document.addEventListener("pointerdown", hide);
document.addEventListener("scroll", hide, { capture: true, passive: true });
