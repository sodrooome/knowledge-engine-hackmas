// All calls to the server live here.

async function json(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

const noteUrl = (name) => `/api/notes/${encodeURIComponent(name)}`;

export const getProfile = () => fetch("/api/profile").then(json);
export const saveProfile = (profile) =>
  fetch("/api/profile", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  }).then(json);
export const testEmbedding = (settings) =>
  fetch("/api/profile/embedding-test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  }).then(json);
export const getHealth = () => fetch("/api/health").then(json);
export const getStatus = () => fetch("/api/status").then(json);
export const getGraph = (path, depth = 1) =>
  fetch(`/api/graph?${new URLSearchParams({ path, depth })}`).then(json);
export const getSuggestions = () => fetch("/api/suggestions").then(json);
export const listNotes = () => fetch("/api/notes").then(json);
export const getNote = (name) => fetch(noteUrl(name)).then(json);
export const deleteNote = (name) =>
  fetch(noteUrl(name), { method: "DELETE" }).then(json);
export const uploadNote = (name, content) =>
  fetch("/api/notes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, content }),
  }).then(json);

/**
 * Ask a question; calls onEvent for each streamed event
 * ({type: "sources"|"search"|"read"|"thinking"|"clarify"|"text"|"error"|"done", ...}).
 * `mode` is "default" or "thinker".
 * Aborting `signal` stops the request (and the server stops Claude).
 */
export async function ask(history, mode, onEvent, signal) {
  const res = await fetch("/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ history, mode }),
    signal,
  });
  if (!res.ok) await json(res); // throws with the server's error message
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) if (line) onEvent(JSON.parse(line));
  }
}
