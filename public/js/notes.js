// "Notes" dialog: upload .md files, list what's uploaded, open or delete a note.
import { deleteNote, getNote, listNotes, uploadNote } from "./api.js";
import { confirmDialog } from "./confirm.js";
import { el } from "./dom.js";
import { showNote } from "./passage.js";
import { toast } from "./toast.js";

const dialog = document.getElementById("notes-dialog");
const list = document.getElementById("notes-list");
const count = document.getElementById("notes-count");
const picker = document.getElementById("files");
const uploadLabel = document.getElementById("upload-label");

const formatSize = (bytes) =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
const formatDate = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

function deleteButton(name) {
  const button = el("button", "btn danger", "Delete");
  button.type = "button";
  button.setAttribute("aria-label", `Delete ${name}`);
  button.onclick = async () => {
    const message = document.createDocumentFragment();
    message.append(
      el("code", null, `uploads/${name}`),
      " will be removed from your vault and from search. This can't be undone.",
    );
    const confirmed = await confirmDialog({
      heading: "Delete note?",
      message,
      confirmLabel: "Delete",
    });
    if (!confirmed) return;
    button.disabled = true;
    try {
      await deleteNote(name);
      toast(`Deleted uploads/${name}`);
    } catch (err) {
      toast(`Couldn't delete ${name}: ${err.message}`, { error: true });
      button.disabled = false;
    }
    refresh();
  };
  return button;
}

function noteRow(note) {
  const open = el("button", "note-open");
  open.type = "button";
  open.append(
    el("b", null, note.name),
    el(
      "small",
      null,
      `${formatSize(note.bytes)} · ${formatDate(note.modified)}`,
    ),
  );
  open.onclick = async () => {
    try {
      showNote(await getNote(note.name));
      dialog.close();
    } catch (err) {
      toast(`Couldn't open ${note.name}: ${err.message}`, { error: true });
    }
  };
  const row = el("li");
  row.append(open, deleteButton(note.name));
  return row;
}

async function refresh() {
  let notes;
  try {
    ({ notes } = await listNotes());
  } catch (err) {
    list.replaceChildren(
      el("li", "empty", `Couldn't load notes: ${err.message}`),
    );
    return;
  }
  count.hidden = notes.length === 0;
  count.textContent = notes.length;
  list.replaceChildren(
    ...(notes.length
      ? notes.map(noteRow)
      : [el("li", "empty", "No uploaded notes yet.")]),
  );
}

/**
 * Upload .md files one by one, with a toast per result. Shared by the Notes dialog and the onboarding.
 * Optional `input`/`label`: the file input and its button text, disabled/updated while uploading.
 * Returns how many files were uploaded.
 */
export async function uploadFiles(files, { input, label } = {}) {
  const idleText = label?.textContent;
  if (input) input.disabled = true;
  let uploaded = 0;
  for (const [i, file] of files.entries()) {
    if (!/\.md$/i.test(file.name)) {
      toast(`Skipped ${file.name}: only .md files can be uploaded.`, {
        error: true,
      });
      continue;
    }
    if (label)
      label.textContent =
        files.length > 1 ? `Uploading ${i + 1}/${files.length}…` : "Uploading…";
    try {
      const out = await uploadNote(file.name, await file.text());
      const chunks = `${out.chunks} chunk${out.chunks === 1 ? "" : "s"}`;
      toast(`${out.replaced ? "Updated" : "Uploaded"} ${out.path} (${chunks})`);
      uploaded++;
    } catch (err) {
      toast(`Couldn't upload ${file.name}: ${err.message}`, { error: true });
    }
  }
  if (label) label.textContent = idleText;
  if (input) input.disabled = false;
  refresh();
  // Lets the onboarding and the example questions react to any upload (dialog, onboarding, or drop).
  if (uploaded)
    document.dispatchEvent(
      new CustomEvent("notes-uploaded", { detail: { count: uploaded } }),
    );
  return uploaded;
}

export function initNotes() {
  // Header "notes" link and the composer's "+" both open the dialog.
  for (const id of ["notes-open", "add-notes"])
    document.getElementById(id).addEventListener("click", () => {
      refresh();
      dialog.showModal();
    });
  document
    .getElementById("notes-close")
    .addEventListener("click", () => dialog.close());
  // Click on the backdrop closes the dialog.
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  picker.addEventListener("change", async () => {
    await uploadFiles([...picker.files], { input: picker, label: uploadLabel });
    picker.value = "";
  });
  refresh(); // fills the count badge on load
}
