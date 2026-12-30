// Small toast notifications (bottom-right). Errors stay longer and use role="alert".
import { el } from "./dom.js";

const container = document.getElementById("toasts");

export function toast(
  message,
  { error = false, ms = error ? 7000 : 4000 } = {},
) {
  const item = el("div", error ? "toast error" : "toast");
  item.setAttribute("role", error ? "alert" : "status");
  const close = el("button", null, "×");
  close.type = "button";
  close.setAttribute("aria-label", "Dismiss");
  item.append(el("span", null, message), close);

  const remove = () => {
    item.remove();
    if (!container.childElementCount) container.hidePopover();
  };
  close.onclick = remove;
  setTimeout(remove, ms);

  container.append(item);
  // Re-show so the toasts sit above any dialog opened since the last one.
  if (container.matches(":popover-open")) container.hidePopover();
  container.showPopover();
}
