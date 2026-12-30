// Drag-and-drop upload: drop .md files anywhere on the page.
import { uploadFiles } from "./notes.js";

const overlay = document.getElementById("drop-overlay");
const hasFiles = (e) => e.dataTransfer?.types.includes("Files");
let depth = 0; // dragenter/dragleave fire for every child element

function show(visible) {
  if (visible === overlay.matches(":popover-open")) return;
  if (visible) overlay.showPopover();
  else overlay.hidePopover();
}

export function initDropzone() {
  document.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    show(true);
  });
  document.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault(); // required to allow the drop
  });
  document.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) show(false);
  });
  document.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); // don't let the browser open the file
    depth = 0;
    show(false);
    uploadFiles([...e.dataTransfer.files]); // non-.md files get a "skipped" toast
  });
}
