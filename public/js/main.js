import { initChat, loadSuggestions } from "./chat.js";
import { initDropzone } from "./dropzone.js";
import { initGraph } from "./graph.js";
import { initNotes } from "./notes.js";
import { initOnboarding } from "./onboarding.js";
import { initTheme } from "./theme.js";

initTheme();
initChat();
initNotes();
initOnboarding();
initDropzone();
initGraph();
// New notes mean new example questions.
document.addEventListener("notes-uploaded", loadSuggestions);
