// First-run onboarding: shown only while the index is empty.
// 1. open the site (done)  2. upload a .md note  3. ask a question (asking removes the intro)
import { getStatus } from "./api.js";
import { uploadFiles } from "./notes.js";

const steps = document.getElementById("onboarding");

function setStep(name, state) {
  const step = steps.querySelector(`[data-step="${name}"]`);
  step.dataset.state = state;
  if (state === "active") step.setAttribute("aria-current", "step");
  else step.removeAttribute("aria-current");
  if (state === "done") step.querySelector(".step-num").textContent = "✓";
}

export async function initOnboarding() {
  let chunks;
  try {
    ({ chunks } = await getStatus());
  } catch {
    return; // server not ready: keep the normal intro
  }
  if (chunks > 0) return;

  document.querySelector(".examples").hidden = true;
  steps.hidden = false;

  const picker = document.getElementById("onboard-files");
  const label = document.getElementById("onboard-label");
  picker.addEventListener("change", async () => {
    await uploadFiles([...picker.files], { input: picker, label });
    picker.value = "";
  });
  // Any successful upload (this button, the Notes dialog, or drag and drop) completes step 2.
  document.addEventListener(
    "notes-uploaded",
    () => {
      setStep("upload", "done");
      setStep("ask", "active");
      document.querySelector(".examples").hidden = false; // questions about the new note
      const question = document.getElementById("question");
      question.placeholder = "Ask about the note you just uploaded…";
      question.focus();
    },
    { once: true },
  );
}
