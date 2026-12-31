// Profile page: name, about, vault habits, avatar, and embedding BYOK.
import { getProfile, saveProfile, testEmbedding } from "./api.js";
import { renderAvatar, squareImage } from "./avatar.js";
import { el } from "./dom.js";
import "./tooltip.js";
import { initChats, renderAccount } from "./chats.js";
import { initTheme } from "./theme.js";
import { toast } from "./toast.js";

const form = document.getElementById("profile-form");
const $ = (id) => document.getElementById(id);
const avatarNode = $("avatar");
const ownKey = $("own-key");
let avatar = null;
let saved = null; // last profile from the server

const MAX_PHOTO = 2 * 1024 * 1024; // 2 MB, checked before cropping

/** Name is required: inline error plus focus. Returns true when valid. */
function checkName() {
  const ok = $("name").value.trim() !== "";
  $("name-error").hidden = ok;
  $("name").setAttribute("aria-invalid", String(!ok));
  return ok;
}

const ownSettings = () => ({
  baseUrl: $("embed-url").value.trim(),
  model: $("embed-model").value.trim(),
  apiKey: $("embed-key").value.trim(),
});

function setTestResult(text, state) {
  const out = $("test-result");
  out.textContent = text;
  out.dataset.state = state ?? "";
}

async function runTest() {
  const button = $("embed-test");
  button.disabled = true;
  setTestResult("Connecting…", "pending");
  try {
    const r = await testEmbedding(ownSettings());
    setTestResult(`Connected · ${r.dimensions} dimensions · ${r.ms} ms`, "ok");
  } catch (err) {
    setTestResult(err.message, "error");
  } finally {
    button.disabled = false;
  }
}

const embedMode = () => form.querySelector('input[name="embed"]:checked').value;

function showAvatar() {
  renderAvatar(avatarNode, { avatar, name: $("name").value });
  $("avatar-remove").hidden = !avatar;
}

function syncEmbed() {
  ownKey.hidden = embedMode() !== "own";
}

function fill(p) {
  saved = p;
  $("name").value = p.name;
  $("about").value = p.about;
  $("vault-notes").value = p.vaultNotes;
  for (const box of form.querySelectorAll('input[name="habit"]'))
    box.checked = (p.vaultHabits ?? []).includes(box.value);
  avatar = p.avatar;
  form.querySelector(
    `input[name="embed"][value="${p.embedding.own ? "own" : "env"}"]`,
  ).checked = true;
  $("embed-url").value = p.embedding.own ? p.embedding.baseUrl : "";
  $("embed-model").value = p.embedding.own ? p.embedding.model : "";
  $("embed-key").value = "";
  $("embed-key").placeholder = p.embedding.keyHint
    ? `Saved key ${p.embedding.keyHint}. Leave empty to keep it.`
    : "Your API key";
  // Status badge: what search uses right now (model + whose key).
  $("embed-current").replaceChildren(
    el("span", "status-dot"),
    el("span", "status-label", "in use"),
    el("code", "status-model", p.embedding.model || "unknown model"),
    el(
      "span",
      `status-key ${p.embedding.own ? "own" : "env"}`,
      p.embedding.own ? `your key ${p.embedding.keyHint}` : "server's key",
    ),
  );
  showAvatar();
  syncEmbed();
}

async function submit(e) {
  e.preventDefault();
  if (!checkName()) {
    toast("Please enter your name before saving.", { error: true });
    $("name").focus();
    return;
  }
  const button = $("save");
  const own = embedMode() === "own";
  const body = {
    name: $("name").value,
    about: $("about").value,
    vaultNotes: $("vault-notes").value,
    vaultHabits: [...form.querySelectorAll('input[name="habit"]:checked')].map(
      (box) => box.value,
    ),
    avatar,
    embedding: own ? { use: "own", ...ownSettings() } : { use: "env" },
  };
  const modelChanged = own
    ? body.embedding.model !== saved.embedding.model || !saved.embedding.own
    : saved.embedding.own;
  button.disabled = true;
  button.textContent = modelChanged ? "Checking key…" : "Saving…";
  try {
    const savedProfile = await saveProfile(body);
    fill(savedProfile);
    renderAccount(savedProfile);
    toast("Profile saved.");
  } catch (err) {
    toast(`Couldn't save: ${err.message}`, { error: true });
  } finally {
    button.disabled = false;
    button.textContent = "Save profile";
  }
}

initTheme();
initChats();
$("name").addEventListener("input", () => {
  showAvatar();
  if (!$("name-error").hidden) checkName(); // clear the error as soon as it's fixed
});
$("embed-test").addEventListener("click", runTest);
// Changed settings make an earlier test result stale.
for (const id of ["embed-url", "embed-model", "embed-key"])
  $(id).addEventListener("input", () => setTestResult(""));
$("avatar-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > MAX_PHOTO) {
    toast(
      `That photo is ${(file.size / 1024 / 1024).toFixed(1)} MB. Please pick one up to 2 MB.`,
      { error: true },
    );
    return;
  }
  try {
    avatar = await squareImage(file);
    showAvatar();
  } catch (err) {
    toast(err.message, { error: true });
  }
});
$("avatar-remove").addEventListener("click", () => {
  avatar = null;
  showAvatar();
});
for (const radio of form.querySelectorAll('input[name="embed"]'))
  radio.addEventListener("change", syncEmbed);
form.addEventListener("submit", submit);

getProfile()
  .then(fill)
  .catch((err) =>
    toast(`Couldn't load your profile: ${err.message}`, { error: true }),
  );
