// Festive Hack-mas mode: falling snow, a sticker on the brand, a snowflake brand dot.
// Off by default; remembered. Snow is skipped for people who prefer reduced motion.
const root = document.documentElement;
const button = document.getElementById("festive");
let canvas = null;
let frame = 0;

function startSnow() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  canvas = document.createElement("canvas");
  canvas.className = "snow";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  const flakes = Array.from({ length: 90 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1 + Math.random() * 2.5,
    speed: 0.0006 + Math.random() * 0.0012,
    drift: Math.random() * Math.PI * 2,
  }));
  const resize = () => {
    canvas.width = innerWidth * devicePixelRatio;
    canvas.height = innerHeight * devicePixelRatio;
  };
  resize();
  addEventListener("resize", resize);
  const draw = () => {
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle =
      getComputedStyle(root).getPropertyValue("--snow").trim() || "#fff";
    for (const f of flakes) {
      f.y += f.speed;
      f.drift += 0.01;
      f.x += Math.sin(f.drift) * 0.0004;
      if (f.y > 1.02) Object.assign(f, { y: -0.02, x: Math.random() });
      ctx.beginPath();
      ctx.arc(
        f.x * width,
        f.y * height,
        f.r * devicePixelRatio,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    frame = requestAnimationFrame(draw);
  };
  draw();
}

function stopSnow() {
  cancelAnimationFrame(frame);
  canvas?.remove();
  canvas = null;
}

function apply(on) {
  root.classList.toggle("festive", on);
  button.setAttribute("aria-pressed", String(on));
  button.title = on ? "Festive mode: on" : "Festive mode";
  if (on && !canvas) startSnow();
  if (!on) stopSnow();
}

export function toggleFestive() {
  const on = !root.classList.contains("festive");
  localStorage.setItem("festive", on ? "on" : "off");
  apply(on);
}

export function initFestive() {
  button.addEventListener("click", toggleFestive);
  apply(localStorage.getItem("festive") === "on");
}
