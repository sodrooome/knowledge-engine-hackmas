// Light/dark toggle. theme-init.js applies the saved choice before first paint.
export function initTheme() {
  const root = document.documentElement;
  const button = document.getElementById("theme");
  const sync = () =>
    button.setAttribute(
      "aria-label",
      root.dataset.theme === "dark"
        ? "Switch to light mode"
        : "Switch to dark mode",
    );
  button.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", root.dataset.theme);
    sync();
  });
  sync();
}
