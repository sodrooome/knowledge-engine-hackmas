import { initChat, loadSuggestions } from "./chat.js";
import { initChats } from "./chats.js";
import { initDropzone } from "./dropzone.js";
import { initPalette } from "./palette.js";
import { initStatus } from "./status.js";
import { initGraph } from "./graph.js";
import { initNotes } from "./notes.js";
import { initOnboarding } from "./onboarding.js";
import "./tooltip.js";
import { initTheme } from "./theme.js";

initTheme();
initChat();
initNotes();
initOnboarding();
initDropzone();
initGraph();
initChats();
initStatus();
initPalette();
// New notes mean new example questions.
document.addEventListener("notes-uploaded", loadSuggestions);
