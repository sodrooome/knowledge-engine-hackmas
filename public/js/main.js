import { initChat, loadSuggestions } from "./chat.js";
import { initDropzone } from "./dropzone.js";
import { initGraph } from "./graph.js";
import { initNotes } from "./notes.js";
import { initOnboarding } from "./onboarding.js";
import { initTheme } from "./theme.js";
import { getProfile } from "./api.js";
import { renderAvatar } from "./avatar.js";

initTheme();
initChat();
initNotes();
initOnboarding();
initDropzone();
initGraph();
// Header avatar links to the profile page.
getProfile()
  .then((p) => renderAvatar(document.getElementById("nav-avatar"), p))
  .catch(() => {});
// New notes mean new example questions.
document.addEventListener("notes-uploaded", loadSuggestions);
