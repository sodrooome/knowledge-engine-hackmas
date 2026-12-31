// Theme button: cycles light -> dark -> festive (dark with snow) -> light. It shows the current
// mode's icon; its label says what a click switches to. theme-init.js applies the saved
// choice before first paint.
import { setFestive } from "./festive.js";

const root = document.documentElement;
const MODES = ["light", "dark", "festive"];
const NAMES = {
  light: "light mode",
  dark: "dark mode",
  festive: "festive mode",
};

export const currentMode = () =>
  root.classList.contains("festive") ? "festive" : root.dataset.theme;
const nextMode = () => MODES[(MODES.indexOf(currentMode()) + 1) % MODES.length];

function sync() {
  const button = document.getElementById("theme");
  const label = `Theme: ${NAMES[currentMode()]}. Switch to ${NAMES[nextMode()]}`;
  button.setAttribute("aria-label", label);
  button.dataset.tip = label;
}

export function setMode(mode) {
  root.dataset.theme = mode === "light" ? "light" : "dark";
  localStorage.setItem("theme", root.dataset.theme);
  localStorage.setItem("festive", mode === "festive" ? "on" : "off");
  setFestive(mode === "festive");
  sync();
}

export function initTheme() {
  document
    .getElementById("theme")
    .addEventListener("click", () => setMode(nextMode()));
  setFestive(currentMode() === "festive"); // start the snow if it was on
  sync();
}
