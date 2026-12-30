// Styled confirmation modal (replaces the browser's confirm() popup).
const dialog = document.getElementById("confirm-dialog");
const title = document.getElementById("confirm-title");
const body = document.getElementById("confirm-body");
const confirmButton = dialog.querySelector('[value="confirm"]');

/**
 * Ask the user to confirm. Resolves true only if they press the confirm button;
 * Cancel, Escape, or a click on the backdrop resolve false.
 * `message` may be a string or a DOM node.
 */
export function confirmDialog({ heading, message, confirmLabel = "Confirm" }) {
  title.textContent = heading;
  body.replaceChildren(message);
  confirmButton.textContent = confirmLabel;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "confirm"),
      { once: true },
    );
  });
}

dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});
