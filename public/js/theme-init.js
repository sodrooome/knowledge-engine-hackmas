// Runs before first paint (classic script in <head>) so the page never flashes the wrong theme.
document.documentElement.dataset.theme =
  localStorage.getItem("theme") ??
  (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
// Festive mode (the theme button's third state) is always on the dark palette.
if (localStorage.getItem("festive") === "on") {
  document.documentElement.classList.add("festive");
  document.documentElement.dataset.theme = "dark";
}
// Chat history sidebar hidden on wide screens (set by its toggle), also before first paint.
if (localStorage.getItem("chats") === "hidden")
  document.documentElement.classList.add("chats-hidden");
