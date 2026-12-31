// Experimental: Obsidian-style local graph of a note ([[wikilinks]], backlinks, #tags).
// A small preview sits in the side panel; clicking it opens a fullscreen view where
// the graph settles live, nodes can be dragged, and clicking another note re-centers on it.
import { getGraph } from "./api.js";
import { el } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const dialog = document.getElementById("graph-dialog");
const stage = document.getElementById("graph-stage");
const title = document.getElementById("graph-title");
const depthToggle = document.getElementById("graph-depth");
let currentPath = null;

const svgEl = (tag, attrs) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};

/**
 * Tiny force simulation: nodes repel, links pull together, everything drifts to the center.
 * Deterministic start (a spiral), so the same graph always settles the same way.
 * `tick(heat)` advances one step; fixed nodes (the center, a dragged node) don't move.
 * ponytail: O(n²) per tick, fine for the server's 80-node cap.
 */
function createSim(graph, width, height) {
  const nodes = graph.nodes.map((n, i) => {
    const angle = i * 2.4; // golden-angle spiral
    const r = 12 * Math.sqrt(i);
    return {
      ...n,
      x: width / 2 + r * Math.cos(angle),
      y: height / 2 + r * Math.sin(angle),
      fixed: false,
    };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links = graph.links
    .map((l) => ({ source: byId.get(l.source), target: byId.get(l.target) }))
    .filter((l) => l.source && l.target);
  const center = byId.get(graph.center);
  if (center)
    Object.assign(center, { x: width / 2, y: height / 2, fixed: true });
  const spread = Math.min(width, height) / 5;

  function tick(heat) {
    for (const a of nodes) {
      a.vx = (width / 2 - a.x) * 0.01;
      a.vy = (height / 2 - a.y) * 0.01;
      for (const b of nodes) {
        if (a === b) continue;
        const dx = a.x - b.x || 0.01;
        const dy = a.y - b.y || 0.01;
        const d2 = Math.max(dx * dx + dy * dy, 25);
        const push = (spread * spread * 0.5) / d2;
        a.vx += (dx / Math.sqrt(d2)) * push;
        a.vy += (dy / Math.sqrt(d2)) * push;
      }
    }
    for (const { source: s, target: t } of links) {
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const d = Math.max(Math.hypot(dx, dy), 1);
      const pull = (d - spread) * 0.05;
      s.vx += (dx / d) * pull;
      s.vy += (dy / d) * pull;
      t.vx -= (dx / d) * pull;
      t.vy -= (dy / d) * pull;
    }
    for (const n of nodes) {
      if (n.fixed) continue;
      n.x = Math.min(width - 20, Math.max(20, n.x + n.vx * heat));
      n.y = Math.min(height - 20, Math.max(20, n.y + n.vy * heat));
    }
  }
  return { nodes, links, center, tick };
}

const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;
let stopAnimation = () => {}; // stops the fullscreen graph's animation loop

/**
 * Draw the graph into `container` as an SVG.
 * live: animate settling and allow dragging nodes (fullscreen). Otherwise a static layout.
 * onPick(node): clicking (not dragging) a note node calls it.
 */
function draw(
  container,
  graph,
  { width, height, labels, onPick, live = false },
) {
  const sim = createSim(graph, width, height);
  const animate = live && !reducedMotion();
  if (!animate) for (let t = 0; t < 300; t++) sim.tick(1 - t / 300);

  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: `graph-svg${live ? " graph-live" : ""}`,
    role: "img",
    "aria-label": `Links of ${graph.nodes.find((n) => n.id === graph.center)?.label}: ${sim.nodes.length - 1} connected`,
  });
  for (const link of sim.links) {
    link.el = svgEl("line", {
      class: `edge${link.target.type === "tag" ? " edge-tag" : ""}`,
    });
    svg.append(link.el);
  }
  for (const node of sim.nodes) {
    const isCenter = node === sim.center;
    const g = svgEl("g", {
      class: `node node-${node.type}${isCenter ? " node-center" : ""}`,
    });
    const r = isCenter ? 9 : node.type === "tag" ? 4 : 6;
    g.append(svgEl("circle", { r }));
    const name = svgEl("title", {});
    name.textContent = node.type === "note" ? node.id : node.label;
    g.append(name);
    if (labels === "all" || isCenter) {
      const text = svgEl("text", { y: r + 13, "text-anchor": "middle" });
      text.textContent =
        node.label.length > 28 ? `${node.label.slice(0, 27)}…` : node.label;
      g.append(text);
    }
    if (onPick && node.type === "note" && !isCenter) {
      g.classList.add("pickable");
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", `Center on ${node.label}`);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick(node);
        }
      });
      if (!live) g.addEventListener("click", () => onPick(node));
    }
    node.el = g;
    svg.append(g);
  }

  const paint = () => {
    for (const { el: line, source, target } of sim.links) {
      line.setAttribute("x1", source.x);
      line.setAttribute("y1", source.y);
      line.setAttribute("x2", target.x);
      line.setAttribute("y2", target.y);
    }
    for (const n of sim.nodes)
      n.el.setAttribute("transform", `translate(${n.x} ${n.y})`);
  };
  paint();
  container.replaceChildren(svg);
  if (!live) return;

  // Live: settle with a cooling "heat"; dragging re-heats so neighbours follow.
  stopAnimation();
  let heat = animate ? 1 : 0;
  let frame = 0;
  const loop = () => {
    sim.tick(heat);
    paint();
    heat *= 0.97;
    frame = heat > 0.02 ? requestAnimationFrame(loop) : 0;
  };
  const reheat = (to) => {
    if (!animate) return paint();
    heat = Math.max(heat, to);
    if (!frame) frame = requestAnimationFrame(loop);
  };
  stopAnimation = () => cancelAnimationFrame(frame);
  if (animate) frame = requestAnimationFrame(loop);

  // Drag any node (pointer events cover mouse, pen, and touch). A press that barely
  // moves counts as a click, which re-centers on note nodes.
  const toSvg = (e) => {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      svg.getScreenCTM().inverse(),
    );
    return { x: pt.x, y: pt.y };
  };
  for (const node of sim.nodes) {
    if (node === sim.center) continue;
    node.el.classList.add("draggable");
    node.el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      node.el.setPointerCapture(e.pointerId);
      const start = { x: e.clientX, y: e.clientY };
      let dragged = false;
      node.fixed = true;
      node.el.classList.add("dragging");
      const move = (ev) => {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 4)
          dragged = true;
        if (!dragged) return;
        Object.assign(node, toSvg(ev));
        reheat(0.3);
        if (!animate) paint();
      };
      const up = () => {
        node.el.removeEventListener("pointermove", move);
        node.fixed = false;
        node.el.classList.remove("dragging");
        if (!dragged && onPick && node.type === "note") onPick(node);
        else reheat(0.2);
      };
      node.el.addEventListener("pointermove", move);
      node.el.addEventListener("pointerup", up, { once: true });
      node.el.addEventListener("pointercancel", up, { once: true });
    });
  }
}

const summary = (graph) => {
  const count = (type) => graph.nodes.filter((n) => n.type === type).length;
  const notes = count("note") - 1;
  const parts = [`${notes} linked note${notes === 1 ? "" : "s"}`];
  if (count("tag"))
    parts.push(`${count("tag")} tag${count("tag") === 1 ? "" : "s"}`);
  if (count("missing")) parts.push(`${count("missing")} unresolved`);
  return parts.join(" · ");
};

/** Small preview box for the side panel; returns the element right away and fills it in. */
export function graphPreview(path) {
  const box = el("button", "graph-preview");
  box.type = "button";
  box.dataset.tip = "Open the graph fullscreen";
  const canvas = el("div", "graph-canvas");
  const caption = el("span", "graph-caption", "Loading links…");
  box.append(el("span", "graph-tag", "graph · experimental"), canvas, caption);
  box.addEventListener("click", () => openGraph(path));

  getGraph(path, 1)
    .then((graph) => {
      if (graph.nodes.length === 1) {
        caption.textContent = "No [[links]] or #tags in this note yet.";
        box.classList.add("graph-empty");
      } else {
        caption.textContent = summary(graph);
      }
      draw(canvas, graph, { width: 320, height: 180, labels: "center" });
    })
    .catch((err) => {
      caption.textContent = `Graph unavailable: ${err.message}`;
      box.disabled = true;
    });
  return box;
}

async function render(path) {
  currentPath = path;
  title.textContent = path;
  stage.replaceChildren(el("p", "graph-loading", "Loading links…"));
  try {
    const graph = await getGraph(path, depthToggle.checked ? 2 : 1);
    if (path !== currentPath) return; // a newer click won
    const { width, height } = stage.getBoundingClientRect();
    draw(stage, graph, {
      width: Math.max(width, 320),
      height: Math.max(height, 240),
      labels: "all",
      onPick: (node) => render(node.id),
      live: true,
    });
    stage.append(el("p", "graph-summary", summary(graph)));
  } catch (err) {
    stage.replaceChildren(
      el("p", "graph-loading", `Graph unavailable: ${err.message}`),
    );
  }
}

export function openGraph(path) {
  dialog.showModal();
  render(path);
}

export function initGraph() {
  document
    .getElementById("graph-close")
    .addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close(); // backdrop
  });
  dialog.addEventListener("close", () => stopAnimation());
  depthToggle.addEventListener(
    "change",
    () => currentPath && render(currentPath),
  );
}
