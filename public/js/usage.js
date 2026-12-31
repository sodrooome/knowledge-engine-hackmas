// Usage page: tokens per day for Claude (input + output, stacked) and embeddings, with
// totals, a per-model table, hover tooltips on every bar, and a table view of each chart.
import { getUsage } from "./api.js";
import { el } from "./dom.js";
import "./tooltip.js";
import { initChats } from "./chats.js";
import { initTheme } from "./theme.js";
import { toast } from "./toast.js";

const $ = (id) => document.getElementById(id);
const tip = $("chart-tip");
const SVG = "http://www.w3.org/2000/svg";
let report = null;

const compact = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const whole = new Intl.NumberFormat("en");
const usd = (v) => (v < 0.01 && v > 0 ? "< $0.01" : `$${v.toFixed(2)}`);
const dayLabel = (date, opts = { month: "short", day: "numeric" }) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en", {
    ...opts,
    timeZone: "UTC",
  });

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** A rect with only its top corners rounded (data ends round, the baseline stays square). */
function topRounded(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return svgEl("path", {
    d: `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`,
  });
}

/** Round axis maximum and 3 ticks, e.g. 0 / 5k / 10k / 15k. */
function ticks(max) {
  if (max <= 0) return [0, 1];
  const step0 = max / 3;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  return [0, step, step * 2, step * 3];
}

/**
 * Stacked bar chart, one bar per day. series: [{ key, label, cls }], value(day, key).
 * Fills are CSS classes so light/dark colors come from the stylesheet.
 */
function barChart(container, days, series, value, describe) {
  const width = container.clientWidth || 600;
  const height = 220;
  const pad = { top: 12, right: 8, bottom: 26, left: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const totals = days.map((d) =>
    series.reduce((n, s) => n + value(d, s.key), 0),
  );
  if (!totals.some(Boolean)) {
    container.replaceChildren(
      emptyState(
        `Nothing in the last ${days.length} days. Ask a question to see it here.`,
      ),
    );
    return;
  }
  const tickValues = ticks(Math.max(...totals));
  const max = tickValues.at(-1);
  const y = (v) => pad.top + plotH - (v / max) * plotH;
  const slot = plotW / days.length;
  const barW = Math.max(2, Math.min(28, slot * 0.7));

  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: "img",
    "aria-label": describe,
  });
  for (const t of tickValues) {
    svg.append(
      svgEl("line", {
        class: "grid",
        x1: pad.left,
        x2: width - pad.right,
        y1: y(t),
        y2: y(t),
      }),
    );
    const label = svgEl("text", {
      class: "axis",
      x: pad.left - 8,
      y: y(t) + 4,
      "text-anchor": "end",
    });
    label.textContent = compact.format(t);
    svg.append(label);
  }
  // Sparse date labels: first, middle, last.
  for (const i of new Set([
    0,
    Math.floor((days.length - 1) / 2),
    days.length - 1,
  ])) {
    const label = svgEl("text", {
      class: "axis",
      x: pad.left + slot * i + slot / 2,
      y: height - 6,
      "text-anchor":
        i === 0 ? "start" : i === days.length - 1 ? "end" : "middle",
    });
    label.textContent = dayLabel(days[i].date);
    svg.append(label);
  }

  days.forEach((day, i) => {
    const x = pad.left + slot * i + (slot - barW) / 2;
    let base = 0;
    const filled = series.filter((s) => value(day, s.key) > 0);
    filled.forEach((s, j) => {
      const v = value(day, s.key);
      const top = y(base + v);
      // 2px surface gap between stacked segments
      const h = Math.max(1, y(base) - top - (j > 0 ? 2 : 0));
      const mark =
        j === filled.length - 1
          ? topRounded(x, top, barW, h, 4)
          : svgEl("rect", { x, y: top, width: barW, height: h });
      mark.setAttribute("class", `bar ${s.cls}`);
      svg.append(mark);
      base += v;
    });
    // Hit target: the whole column, bigger than the bar.
    const hit = svgEl("rect", {
      class: "hit",
      x: pad.left + slot * i,
      y: pad.top,
      width: slot,
      height: plotH,
      tabindex: totals[i] > 0 ? 0 : -1,
    });
    const show = () => showTip(hit, day, series, value);
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("pointerleave", hideTip);
    hit.addEventListener("blur", hideTip);
    svg.append(hit);
  });
  container.replaceChildren(svg);
}

function showTip(target, day, series, value) {
  const rows = series.map((s) => {
    const row = el("div", "tip-row");
    const swatch = el("span", `swatch ${s.cls}`);
    row.append(
      swatch,
      el("span", null, s.label),
      el("b", null, whole.format(value(day, s.key))),
    );
    return row;
  });
  tip.replaceChildren(
    el(
      "div",
      "tip-date",
      dayLabel(day.date, { weekday: "short", month: "short", day: "numeric" }),
    ),
    ...rows,
  );
  if (series.length > 1) {
    const total = series.reduce((n, s) => n + value(day, s.key), 0);
    const row = el("div", "tip-row tip-total");
    row.append(
      el("span"),
      el("span", null, "Total"),
      el("b", null, whole.format(total)),
    );
    tip.append(row);
  }
  tip.hidden = false;
  const r = target.getBoundingClientRect();
  const left = Math.min(
    r.left + r.width / 2,
    innerWidth - tip.offsetWidth / 2 - 8,
  );
  tip.style.left = `${Math.max(tip.offsetWidth / 2 + 8, left)}px`;
  tip.style.top = `${r.top}px`;
}
const hideTip = () => (tip.hidden = true);

/** Shown in place of an empty chart or table. */
function emptyState(detail) {
  const box = el("div", "usage-empty");
  box.append(el("strong", null, "No usage yet"), el("span", null, detail));
  return box;
}

function table(headers, rows) {
  if (!rows.length) return emptyState("Nothing in this range.");
  const t = el("table");
  const head = el("tr");
  for (const h of headers) head.append(el("th", null, h));
  t.append(el("thead"), el("tbody"));
  t.tHead.append(head);
  for (const row of rows) {
    const tr = el("tr");
    for (const cell of row) tr.append(el("td", null, cell));
    t.tBodies[0].append(tr);
  }
  const wrap = el("div", "table-wrap");
  wrap.append(t);
  return wrap;
}

function legend(series) {
  const box = el("div", "legend");
  for (const s of series) {
    const item = el("span", "legend-item");
    item.append(el("span", `swatch ${s.cls}`), el("span", null, s.label));
    box.append(item);
  }
  return box;
}

const CLAUDE = [
  { key: "input", label: "Input", cls: "s1" },
  { key: "output", label: "Output", cls: "s2" },
];
const EMBED = [{ key: "tokens", label: "Tokens (est.)", cls: "s1" }];

function tile(label, value, sub) {
  const box = el("div", "usage-tile");
  box.append(el("div", "tile-label", label), el("div", "tile-value", value));
  if (sub) box.append(el("div", "tile-sub", sub));
  return box;
}

function render() {
  const { days, models, unpriced, range } = report;
  const sum = (pick) => days.reduce((n, d) => n + pick(d), 0);
  const input = sum((d) => d.claude.input);
  const output = sum((d) => d.claude.output);
  const spend = sum((d) => d.claude.cost);
  const embedTokens = sum((d) => d.embedding.tokens);
  const requests = sum((d) => d.claude.requests);

  $("tiles").replaceChildren(
    tile(
      "Claude tokens",
      compact.format(input + output),
      `${compact.format(input)} in · ${compact.format(output)} out`,
    ),
    tile(
      "Claude cost",
      usd(spend),
      unpriced ? "estimate; some models unpriced" : "estimate, list prices",
    ),
    tile("Claude requests", whole.format(requests), "one per agent step"),
    tile(
      "Embedding tokens",
      compact.format(embedTokens),
      `${whole.format(sum((d) => d.embedding.requests))} requests · estimated`,
    ),
  );

  $("claude-sub").textContent =
    `Last ${range} days. Input includes your notes sent as context.`;
  $("claude-sub").after(legend(CLAUDE));
  barChart(
    $("claude-chart"),
    days,
    CLAUDE,
    (d, k) => d.claude[k],
    `Claude tokens per day over the last ${range} days: ${whole.format(input)} input and ${whole.format(output)} output.`,
  );
  $("claude-table").replaceChildren(
    table(
      ["Day", "Requests", "Input", "Output", "Cost (est.)"],
      days
        .filter((d) => d.claude.requests)
        .map((d) => [
          d.date,
          whole.format(d.claude.requests),
          whole.format(d.claude.input),
          whole.format(d.claude.output),
          usd(d.claude.cost),
        ]),
    ),
  );

  $("embed-sub").textContent =
    `Last ${range} days. Searches and uploads; about 4 characters per token.`;
  barChart(
    $("embed-chart"),
    days,
    EMBED,
    (d, k) => d.embedding[k],
    `Estimated embedding tokens per day over the last ${range} days: ${whole.format(embedTokens)} in total.`,
  );
  $("embed-table").replaceChildren(
    table(
      ["Day", "Requests", "Texts", "Tokens (est.)"],
      days
        .filter((d) => d.embedding.requests)
        .map((d) => [
          d.date,
          whole.format(d.embedding.requests),
          whole.format(d.embedding.texts),
          whole.format(d.embedding.tokens),
        ]),
    ),
  );

  const rows = [
    ...Object.entries(models.claude).map(([m, r]) => [
      m,
      "Claude",
      whole.format(r.requests),
      `${whole.format(r.input)} in · ${whole.format(r.output)} out`,
      r.cost === null ? "—" : usd(r.cost),
    ]),
    ...Object.entries(models.embedding).map(([m, r]) => [
      m,
      "Embeddings",
      whole.format(r.requests),
      `≈ ${whole.format(r.tokens)}`,
      "—",
    ]),
  ];
  $("models").replaceChildren(
    table(["Model", "Kind", "Requests", "Tokens", "Cost (est.)"], rows),
  );
  $("price-note").textContent =
    `Costs are estimates from list prices (${Object.entries(report.prices)
      .map(
        ([m, p]) =>
          `${m}: $${p.input} in / $${p.output} out per million tokens`,
      )
      .join("; ")}), not your bill. Embedding costs aren't estimated.`;
}

async function load(days) {
  for (const b of document.querySelectorAll(".range"))
    b.setAttribute("aria-pressed", String(Number(b.dataset.days) === days));
  try {
    report = await getUsage(days);
  } catch (err) {
    return toast(`Couldn't load usage: ${err.message}`, { error: true });
  }
  document.querySelectorAll(".legend").forEach((n) => n.remove());
  render();
}

initTheme();
initChats();
for (const b of document.querySelectorAll(".range"))
  b.addEventListener("click", () => load(Number(b.dataset.days)));
let resizeTimer;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!report) return;
    document.querySelectorAll(".legend").forEach((n) => n.remove());
    render();
  }, 150);
});
addEventListener("scroll", hideTip, { passive: true });
load(30);
