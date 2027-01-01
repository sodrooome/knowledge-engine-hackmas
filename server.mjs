// Web chat over the vault: search with knowledge-engine, answer with Claude
// through the Fly.io Sprites connector (ANTHROPIC_BASE_URL + placeholder key from .env).
import http from "node:http";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { bootstrapRag } from "knowledge-engine";
// Deep imports: the package's main entry only exports bootstrapRag.
import {
  parseMarkdown,
  chunkSections,
} from "knowledge-engine/dist/parser/index.js";
import {
  extractFrontmatter,
  hashString,
} from "knowledge-engine/dist/utils/index.js";
import {
  createOpenAICompatibleEmbedding,
  probeDimensions,
} from "knowledge-engine/dist/embedding/index.js";
import { log } from "./logger.mjs";

const PORT = Number(process.env.PORT ?? 8080);
const MODEL = "claude-opus-5-6";
const TOP_K = 6;
const MAX_BODY = 256 * 1024;
const MAX_UPLOAD = 2 * 1024 * 1024; // per note
const MAX_TURNS = 20;
const VAULT_DIR = resolve(process.env.VAULT_PATH ?? "./vault");
const UPLOAD_DIR = join(VAULT_DIR, "uploads");

// Static files: only what exists in public/ at startup can be served (no path traversal).
// Files are read per request, so edits show up on reload; new files need a restart.
const PUBLIC_DIR = fileURLToPath(new URL("./public/", import.meta.url));
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};
const staticFiles = new Map(
  readdirSync(PUBLIC_DIR, { recursive: true })
    .filter((file) => CONTENT_TYPES[extname(file)])
    .map((file) => ["/" + file.split(sep).join("/"), join(PUBLIC_DIR, file)]),
);
staticFiles.set("/", join(PUBLIC_DIR, "index.html"));
const client = new Anthropic();
let runtimePromise; // bootstrapped on first use (probes the embedding API)

// Profile: name, about, vault habits, avatar, and an optional own embedding key (BYOK).
// Kept on the Sprite's disk next to the index; the key is never sent back to the browser.
const PROFILE_PATH = resolve(process.env.PROFILE_PATH ?? "./data/profile.json");
const EMPTY_PROFILE = {
  name: "",
  about: "",
  vaultNotes: "",
  vaultHabits: [], // keys of VAULT_HABITS, picked on the profile page
  avatar: null,
  embedding: null, // { baseUrl, model, apiKey } overrides EMBEDDING_* from .env
};
let profile = { ...EMPTY_PROFILE };
try {
  profile = {
    ...EMPTY_PROFILE,
    ...JSON.parse(readFileSync(PROFILE_PATH, "utf8")),
  };
} catch (err) {
  if (err.code !== "ENOENT")
    log.warn("profile unreadable, using defaults", { err });
}

// Chat history: one JSON file per conversation, next to the profile (same disk, same privacy).
/**
 * Write JSON via a temp file and a rename, so a crash mid-write never leaves a cut-off
 * file behind (the profile holds the BYOK key; a chat holds the whole conversation).
 */
async function writeJsonAtomic(path, value, space) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, space), { mode: 0o600 });
  await rename(tmp, path);
}

const CHATS_DIR = resolve(
  process.env.CHATS_PATH ?? join(dirname(PROFILE_PATH), "chats"),
);
const CHAT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const chatFile = (id) => join(CHATS_DIR, `${id}.json`);
const readChat = async (id) => JSON.parse(await readFile(chatFile(id), "utf8"));
const writeChat = (chat) => writeJsonAtomic(chatFile(chat.id), chat);

/**
 * Run read-modify-write steps on one chat one at a time, so two answers finishing together
 * (two tabs) or a rename during an answer can't overwrite each other's change.
 */
const chatQueues = new Map();
function withChat(id, fn) {
  const run = (chatQueues.get(id) ?? Promise.resolve()).then(fn);
  const settled = run.catch(() => {});
  chatQueues.set(id, settled);
  settled.then(() => {
    if (chatQueues.get(id) === settled) chatQueues.delete(id);
  });
  return run;
}

/** Append one finished turn; the first turn creates the chat, titled by its question. */
const saveTurn = (id, turn) => withChat(id, () => appendTurn(id, turn));
async function appendTurn(id, turn) {
  const chat = await readChat(id).catch((err) => {
    if (err.code !== "ENOENT") throw err;
    return {
      id,
      title: turn.question.slice(0, 80),
      created: turn.at,
      turns: [],
    };
  });
  chat.turns.push(turn);
  chat.updated = turn.at;
  await writeChat(chat);
}

/**
 * Chats for the sidebar, newest first.
 * ponytail: reads every chat file per call; keep an index file if histories get large.
 */
async function listChats() {
  const files = await readdir(CHATS_DIR).catch((err) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const chats = await Promise.all(
    files
      .filter((f) => CHAT_ID.test(f.replace(/\.json$/, "")))
      .map(async (f) => {
        try {
          const { id, title, created, updated, turns } = JSON.parse(
            await readFile(join(CHATS_DIR, f), "utf8"),
          );
          return { id, title, created, updated, turns: turns.length };
        } catch {
          return null; // unreadable file: leave it out of the list
        }
      }),
  );
  return chats
    .filter(Boolean)
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

// Usage: tokens per UTC day and model, for the usage page. Counts only, never content.
// Claude counts come from the API's usage; embedding tokens are estimated (~4 characters a
// token), since the embedding client doesn't return the provider's count.
const USAGE_PATH = resolve(
  process.env.USAGE_PATH ?? join(dirname(PROFILE_PATH), "usage.json"),
);
// USD per million tokens, for the cost estimate. Models not listed show no cost.
const PRICES = { "claude-opus-5-6": { input: 4, output: 20 } };
let usage = { days: {} }; // { days: { "YYYY-MM-DD": { claude: {model: {...}}, embedding: {model: {...}} } } }
try {
  usage = JSON.parse(readFileSync(USAGE_PATH, "utf8"));
} catch (err) {
  if (err.code !== "ENOENT")
    log.warn("usage file unreadable, starting over", { err });
}
let usageTimer;
/**
 * Writes at most every 2 s; a stop or restart (SIGTERM/SIGINT) flushes pending counts.
 * ponytail: a hard crash can still lose the last 2 s of counts.
 */
function saveUsageSoon() {
  usageTimer ??= setTimeout(async () => {
    usageTimer = undefined;
    try {
      await writeJsonAtomic(USAGE_PATH, usage);
    } catch (err) {
      log.error("usage save failed", { err });
    }
  }, 2000);
}
function flushUsageSync() {
  if (!usageTimer) return;
  clearTimeout(usageTimer);
  usageTimer = undefined;
  mkdirSync(dirname(USAGE_PATH), { recursive: true });
  const tmp = `${USAGE_PATH}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(usage), { mode: 0o600 });
  renameSync(tmp, USAGE_PATH);
}
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    try {
      flushUsageSync();
    } catch (err) {
      log.error("usage save failed", { err });
    }
    process.exit(0);
  });
function addUsage(kind, model, counts) {
  const day = new Date().toISOString().slice(0, 10);
  const byModel = ((usage.days[day] ??= {})[kind] ??= {});
  const row = (byModel[model] ??= {});
  for (const [k, v] of Object.entries(counts)) row[k] = (row[k] ?? 0) + v;
  saveUsageSoon();
}
/** Count every embedding call the server makes (searches, uploads). */
function metered(runtime) {
  const embed = runtime.provider.embed.bind(runtime.provider);
  runtime.provider.embed = async (texts, task) => {
    const vectors = await embed(texts, task);
    const chars = texts.reduce((n, t) => n + t.length, 0);
    addUsage("embedding", runtime.provider.model, {
      requests: 1,
      texts: texts.length,
      tokens: Math.ceil(chars / 4),
    });
    return vectors;
  };
  return runtime;
}
const cost = (model, input, output) =>
  PRICES[model]
    ? (input * PRICES[model].input + output * PRICES[model].output) / 1e6
    : null;

/** Daily totals for the last `range` days (oldest first, empty days included), plus per-model totals. */
function usageReport(range) {
  const days = [];
  const models = { claude: {}, embedding: {} };
  let unpriced = false;
  for (let i = range - 1; i >= 0; i--) {
    const date = new Date(Date.now() - i * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const day = usage.days[date] ?? {};
    const claude = { requests: 0, input: 0, output: 0, cost: 0 };
    for (const [model, r] of Object.entries(day.claude ?? {})) {
      const c = cost(model, r.input ?? 0, r.output ?? 0);
      if (c === null) unpriced = true;
      claude.requests += r.requests ?? 0;
      claude.input += r.input ?? 0;
      claude.output += r.output ?? 0;
      claude.cost += c ?? 0;
      const m = (models.claude[model] ??= {
        requests: 0,
        input: 0,
        output: 0,
        cost: c === null ? null : 0,
      });
      m.requests += r.requests ?? 0;
      m.input += r.input ?? 0;
      m.output += r.output ?? 0;
      if (m.cost !== null) m.cost += c;
    }
    const embedding = { requests: 0, texts: 0, tokens: 0 };
    for (const [model, r] of Object.entries(day.embedding ?? {})) {
      for (const k of ["requests", "texts", "tokens"])
        embedding[k] += r[k] ?? 0;
      const m = (models.embedding[model] ??= {
        requests: 0,
        texts: 0,
        tokens: 0,
      });
      for (const k of ["requests", "texts", "tokens"]) m[k] += r[k] ?? 0;
    }
    days.push({ date, claude, embedding });
  }
  return { range, days, models, unpriced, prices: PRICES };
}

/** Env for the RAG runtime: .env values, overridden by the profile's own embedding settings. */
function ragEnv(embedding = profile.embedding) {
  if (!embedding) return process.env;
  return {
    ...process.env,
    EMBEDDING_BASE_URL: embedding.baseUrl,
    EMBEDDING_MODEL: embedding.model,
    EMBEDDING_API_KEY: embedding.apiKey,
  };
}

function getRuntime() {
  runtimePromise ??= (async () => {
    const started = performance.now();
    const rt = metered(await bootstrapRag({ env: ragEnv() }));
    log.info("rag runtime ready", {
      embeddingModel: rt.provider.model,
      dimensions: rt.dimensions,
      ms: Math.round(performance.now() - started),
    });
    return rt;
  })().catch((err) => {
    runtimePromise = undefined; // retry on the next request instead of caching the failure
    throw err;
  });
  return runtimePromise;
}

const since = (t) => Math.round(performance.now() - t);

// Health for the status pill: uptime and the last answers (timings only, never content).
const STARTED_AT = Date.now();
const ON_SPRITE = /sprite\.internal/.test(process.env.ANTHROPIC_BASE_URL ?? "");
const recentAnswers = []; // { at, ok, mode?, ms?, firstTokenMs?, error? }, newest last
function recordAnswer(entry) {
  recentAnswers.push({ at: new Date().toISOString(), ...entry });
  if (recentAnswers.length > 20) recentAnswers.shift();
}
const median = (values) => {
  const sorted = values
    .filter((v) => typeof v === "number")
    .sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

const SYSTEM = `You are a personal agent that answers questions from the user's own notes (their Obsidian vault).
Each question comes with numbered excerpts in <notes>. If they don't fully answer it, call search_notes with a
short, focused query to find more, for example a section the excerpts mention but don't include. You may search
a few times; stop as soon as you have what you need.
Ground your answer in the notes and cite the excerpts you use inline as [1], [2], etc., using the numbers shown
in <notes> and in search results. If the notes don't cover the question, say so plainly before adding anything
from general knowledge, and mark that part as not from the notes.
Keep answers concise. Use Markdown (short paragraphs, lists, bold) where it helps.`;

const SEARCH_TOOL = {
  name: "search_notes",
  description:
    "Semantic search over the user's notes. Returns numbered excerpts (file, heading, line range, text) " +
    "to cite as [n]. Use a short, specific query; rephrase instead of repeating a query that found nothing new.",
  input_schema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "What to look for, e.g. 'root cause of the worker freeze'.",
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
  strict: true,
  eager_input_streaming: true,
};

const READ_NOTE_TOOL = {
  name: "read_note",
  description:
    "Read a whole note from the vault, by its path (as shown in excerpts, e.g. 'testing/Chaos engineering.md') " +
    "or by its name as written in a [[wikilink]] (e.g. 'Chaos engineering'). Returns the note as a new numbered " +
    "excerpt to cite as [n]. Use it when an excerpt is cut off or when following a [[link]] looks useful.",
  input_schema: {
    type: "object",
    properties: {
      note: {
        type: "string",
        description: "Vault path or wikilink name of the note.",
      },
    },
    required: ["note"],
    additionalProperties: false,
  },
  strict: true,
  eager_input_streaming: true,
};

const ASK_USER_TOOL = {
  name: "ask_user",
  description:
    "Ask the user one short clarifying question, with 2 to 4 short answer options they can click. " +
    "This ends your turn; their choice arrives as their next message. Only use it when the question is " +
    "ambiguous in a way that changes the answer (e.g. it could mean two different notes or topics), never " +
    "for things the notes already answer.",
  input_schema: {
    type: "object",
    properties: {
      question: { type: "string", description: "The question to ask." },
      options: {
        type: "array",
        items: { type: "string" },
        description: "2 to 4 short answers the user can pick from.",
      },
    },
    required: ["question", "options"],
    additionalProperties: false,
  },
  strict: true,
  eager_input_streaming: true,
};

const THINKER_SYSTEM = `${SYSTEM}

Thinker mode: the user wants a thorough answer. Explore before answering: search from a few angles, use
read_note to read whole notes when excerpts are cut off, and follow [[wikilinks]] that look relevant. Connect
ideas across notes and say how they relate. If the question is ambiguous in a way that changes the answer,
call ask_user first instead of guessing.`;

/** Per-mode settings. Default stays fast; Thinker thinks longer, explores more, and may ask back. */
const MODES = {
  default: {
    effort: "medium",
    maxSteps: 4, // follow-up tool calls (searches) per question
    system: SYSTEM,
    tools: [SEARCH_TOOL],
    thinking: undefined, // adaptive, nothing shown
  },
  thinker: {
    effort: "high",
    maxSteps: 10, // searches + note reads
    system: THINKER_SYSTEM,
    tools: [SEARCH_TOOL, READ_NOTE_TOOL, ASK_USER_TOOL],
    thinking: { type: "adaptive", display: "summarized" }, // streamed to the "thinking" block
  },
};
const MAX_NOTE_CHARS = 12000;

function readJson(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) reject(new Error("Request too large"));
      else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** history: [{role: "user"|"assistant", content: string}], ending with the new user question. */
function validHistory(h) {
  return (
    Array.isArray(h) &&
    h.length > 0 &&
    h.length <= MAX_TURNS * 2 &&
    h.every(
      (m) =>
        (m?.role === "user" || m?.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim() !== "",
    ) &&
    h.at(-1).role === "user"
  );
}

const formatSource = (s) =>
  `[${s.n}] ${s.path} · ${s.heading || "(no heading)"} · L${s.startLine}-${s.endLine}\n${s.text}`;

/**
 * Search the index and number new hits after the ones already shown.
 * `seen` maps chunk id -> source number, so a chunk keeps its number across searches.
 */
async function searchNotes(runtime, query, sources, seen) {
  const [vector] = await runtime.provider.embed([query], "query");
  const hits = await runtime.store.search([...vector], TOP_K);
  const fresh = [];
  const repeats = [];
  for (const { chunk, distance } of hits) {
    if (seen.has(chunk.id)) {
      repeats.push(seen.get(chunk.id));
      continue;
    }
    const source = {
      n: sources.length + 1,
      path: chunk.sourcePath,
      heading: chunk.headingPath.join(" / "),
      startLine: chunk.location.startLine,
      endLine: chunk.location.endLine,
      text: chunk.text,
      distance, // cosine distance to the query; the client lists closest first
    };
    seen.set(chunk.id, source.n);
    sources.push(source);
    fresh.push(source);
  }
  return { fresh, repeats };
}

/** Find a vault note by path or [[wikilink]] name; returns its vault-relative path or null. */
async function findNote(ref) {
  const wanted = ref
    .trim()
    .replace(/^\[\[|\]\]$/g, "")
    .replace(/[#|].*$/, "")
    .replace(/\.md$/i, "")
    .toLowerCase();
  const paths = (await vaultFiles())
    .map((abs) => relative(VAULT_DIR, abs).split(sep).join("/"))
    .sort();
  return (
    paths.find((p) => p.replace(/\.md$/i, "").toLowerCase() === wanted) ??
    paths.find(
      (p) => basename(p).replace(/\.md$/i, "").toLowerCase() === wanted,
    ) ??
    null
  );
}

/**
 * Answer one question as a small agent loop: search once up front, then let Claude call
 * tools (up to mode.maxSteps) before it writes the answer. Thinker mode adds read_note and
 * ask_user, and streams thinking summaries.
 * Streams NDJSON events: sources, search, read, thinking, clarify, text, error.
 */
async function ask(history, send, rlog, signal, modeName) {
  const mode = MODES[modeName];
  const started = performance.now();
  const runtime = await getRuntime();
  const question = history.at(-1).content;
  const sources = [];
  const seen = new Map(); // chunk id or "note:<path>" -> source number

  const first = await searchNotes(runtime, question, sources, seen);
  send({ type: "sources", sources: first.fresh });
  // Question and query text stay out of the logs; lengths are enough to debug with.
  rlog.debug("retrieved", {
    mode: modeName,
    questionChars: question.length,
    hits: first.fresh.length,
    ms: since(started),
  });

  const notes = first.fresh.map(formatSource).join("\n\n");
  const messages = [
    ...history.slice(0, -1),
    {
      role: "user",
      content: `<notes>\n${notes || "(no matching notes)"}\n</notes>\n\n${question}`,
    },
  ];

  let steps = 0;
  let clarified = false;

  async function search(query, reply) {
    send({ type: "search", query });
    const { fresh, repeats } = await searchNotes(runtime, query, sources, seen);
    send({ type: "sources", sources: fresh });
    rlog.debug("searched", {
      queryChars: query.length,
      fresh: fresh.length,
      repeats: repeats.length,
    });
    const already = repeats.length
      ? `Also matched excerpts you already have: ${repeats.map((n) => `[${n}]`).join(", ")}.`
      : "";
    return reply(
      fresh.length
        ? [fresh.map(formatSource).join("\n\n"), already]
            .filter(Boolean)
            .join("\n\n")
        : `No new excerpts. ${already || "Nothing matched."}`,
    );
  }

  async function readNote(ref, reply) {
    const path = await findNote(ref);
    if (!path) return reply(`No note named "${ref}" in the vault.`, true);
    const key = `note:${path}`;
    if (seen.has(key))
      return reply(`You already read this note: [${seen.get(key)}].`);
    const content = await readFile(join(VAULT_DIR, path), "utf8");
    const text =
      content.length > MAX_NOTE_CHARS
        ? `${content.slice(0, MAX_NOTE_CHARS)}\n… (cut off)`
        : content;
    const source = {
      n: sources.length + 1,
      path,
      heading: "(whole note)",
      startLine: 1,
      endLine: text.split("\n").length,
      text,
    };
    seen.set(key, source.n);
    sources.push(source);
    send({ type: "read", path });
    send({ type: "sources", sources: [source] });
    rlog.debug("read note", { chars: text.length });
    return reply(formatSource(source));
  }

  async function runTool(block) {
    const reply = (content, isError = false) => ({
      type: "tool_result",
      tool_use_id: block.id,
      content,
      ...(isError && { is_error: true }),
    });
    // Streamed tool input isn't validated by the API (eager_input_streaming), so check it here.
    const input = block.input ?? {};
    const text = (v) =>
      typeof v === "string" && v.trim() !== "" && v.length <= 500;
    if (!mode.tools.some((t) => t.name === block.name))
      return reply(`Unknown tool: ${block.name}.`, true);
    if (steps >= mode.maxSteps)
      return reply(
        "Step limit reached for this question. Answer now with the excerpts you have.",
      );
    steps++;
    if (block.name === SEARCH_TOOL.name) {
      if (!text(input.query))
        return reply("Invalid input: expected { query: string }.", true);
      return search(input.query, reply);
    }
    if (!text(input.note))
      return reply("Invalid input: expected { note: string }.", true);
    return readNote(input.note, reply);
  }

  /** ask_user ends the turn: show the question with clickable options. Returns false if invalid. */
  function askUser(input) {
    const options = Array.isArray(input?.options)
      ? input.options
          .filter((o) => typeof o === "string" && o.trim())
          .map((o) => o.trim().slice(0, 120))
          .slice(0, 4)
      : [];
    if (typeof input?.question !== "string" || !input.question.trim())
      return false;
    send({ type: "clarify", question: input.question.trim(), options });
    return true;
  }

  const claudeStarted = performance.now();
  let firstTokenMs;
  let inputTokens = 0;
  let outputTokens = 0;
  let final;
  // One more turn than steps, so Claude can always answer after its last tool call.
  for (let turn = 0; turn <= mode.maxSteps + 1; turn++) {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 64000,
        output_config: { effort: mode.effort },
        ...(mode.thinking && { thinking: mode.thinking }),
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: mode.system + profilePrompt(),
        tools: mode.tools,
        messages,
      },
      { signal },
    );
    for await (const event of stream) {
      if (event.type !== "content_block_delta") continue;
      if (event.delta.type === "text_delta") {
        firstTokenMs ??= since(claudeStarted);
        send({ type: "text", text: event.delta.text });
      } else if (
        event.delta.type === "thinking_delta" &&
        event.delta.thinking
      ) {
        send({ type: "thinking", text: event.delta.thinking });
      }
    }
    final = await stream.finalMessage();
    addUsage("claude", final.model, {
      requests: 1,
      input:
        final.usage.input_tokens +
        (final.usage.cache_creation_input_tokens ?? 0) +
        (final.usage.cache_read_input_tokens ?? 0),
      output: final.usage.output_tokens,
    });
    inputTokens += final.usage.input_tokens;
    outputTokens += final.usage.output_tokens;
    // Run tools only on a tool_use stop (a refusal or fallback can leave a partial call behind).
    if (final.stop_reason !== "tool_use") break;
    const calls = final.content.filter((b) => b.type === "tool_use");
    const question = calls.find((b) => b.name === ASK_USER_TOOL.name);
    if (
      question &&
      mode.tools.includes(ASK_USER_TOOL) &&
      askUser(question.input)
    ) {
      clarified = true; // the user's pick comes back as their next message
      break;
    }
    messages.push({ role: "assistant", content: final.content }); // unchanged: keeps thinking blocks valid
    const results = [];
    for (const block of calls)
      results.push(
        block === question
          ? {
              type: "tool_result",
              tool_use_id: block.id,
              content: "Invalid input: expected { question, options }.",
              is_error: true,
            }
          : await runTool(block),
      );
    messages.push({ role: "user", content: results });
  }

  const fields = {
    mode: modeName,
    model: final.model, // differs from MODEL when a fallback answered
    stopReason: clarified ? "ask_user" : final.stop_reason,
    turns: history.length,
    steps,
    sources: sources.length,
    inputTokens,
    outputTokens,
    firstTokenMs,
    ms: since(started),
  };
  recordAnswer({ ok: true, mode: modeName, ms: fields.ms, firstTokenMs });
  if (clarified) {
    rlog.info("asked user", fields);
  } else if (final.stop_reason === "refusal") {
    rlog.warn("answer refused", fields);
    send({ type: "error", message: "Claude declined to answer this one." });
  } else if (final.stop_reason === "schema_enforcement_failed") {
    rlog.warn("answer failed schema", fields);
    send({ type: "error", message: "Something went wrong. Please ask again." });
  } else if (final.stop_reason === "tool_use") {
    rlog.warn("too many steps", fields);
    send({ type: "error", message: "Stopped after too many steps." });
  } else {
    rlog.info("answered", fields);
  }
}

/** Absolute paths of every .md file in the vault, skipping hidden folders (.obsidian, .git, …). */
async function vaultFiles() {
  const files = [];
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith(".") || files.length >= 5000) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(path);
    }
  }
  await walk(VAULT_DIR);
  return files;
}

const WIKILINK = /\[\[([^\]|#^]+)[^\]]*\]\]/g; // [[Note]], [[Note|alias]], [[Note#heading]]
const INLINE_TAG = /(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu; // #tag, not "#1" or "# Heading"
const MAX_GRAPH_NODES = 80;

/** A note's outgoing wikilink targets (raw names) and its tags (frontmatter + inline). */
function parseLinks(content) {
  let frontmatter = null;
  let body = content;
  try {
    ({ frontmatter, body } = extractFrontmatter(content));
  } catch {
    // malformed YAML: still read links from the whole file
  }
  body = body.replace(/```[\s\S]*?```|`[^`\n]*`/g, ""); // no links/tags inside code
  const links = [...body.matchAll(WIKILINK)].map((m) => m[1].trim());
  const raw = frontmatter?.tags ?? frontmatter?.tag ?? [];
  const tags = new Set(
    [
      ...(Array.isArray(raw) ? raw : String(raw).split(/[\s,]+/)),
      ...[...body.matchAll(INLINE_TAG)].map((m) => m[1]),
    ]
      .map((t) => String(t).replace(/^#/, "").trim().toLowerCase())
      .filter(Boolean),
  );
  return { links, tags: [...tags] };
}

/**
 * Obsidian-style local graph around one note: notes it links to, notes linking to it
 * (up to `depth` hops), plus the tags of the notes shown. Unresolved [[links]] become
 * "missing" nodes, like Obsidian's ghost notes.
 * ponytail: reads the whole vault per request; cache by mtime if vaults get large.
 */
async function noteGraph(centerPath, depth) {
  const files = await vaultFiles();
  const notes = new Map(); // vault-relative path -> { links, tags }
  const byName = new Map(); // lowercase name or path without .md -> relative path
  await Promise.all(
    files.map(async (abs) => {
      const rel = relative(VAULT_DIR, abs).split(sep).join("/");
      notes.set(rel, parseLinks(await readFile(abs, "utf8").catch(() => "")));
    }),
  );
  for (const rel of [...notes.keys()].sort()) {
    const noExt = rel.replace(/\.md$/i, "").toLowerCase();
    byName.set(noExt, rel);
    const name = noExt.split("/").pop();
    if (!byName.has(name)) byName.set(name, rel); // first match wins, like Obsidian's shortest path
  }
  if (!notes.has(centerPath)) return null;

  const resolveLink = (name) =>
    byName.get(name.toLowerCase().replace(/\.md$/i, "")) ?? null;
  const out = new Map(); // path -> Set(target ids)
  const backlinks = new Map(); // path -> Set(paths)
  for (const [path, { links }] of notes) {
    const targets = new Set(
      links.map((l) => resolveLink(l) ?? `missing:${l.toLowerCase()}`),
    );
    targets.delete(path);
    out.set(path, targets);
    for (const t of targets) {
      if (!backlinks.has(t)) backlinks.set(t, new Set());
      backlinks.get(t).add(path);
    }
  }

  // Breadth-first over links in both directions.
  const nodes = new Map([[centerPath, 0]]);
  let frontier = [centerPath];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next = [];
    for (const id of frontier) {
      const neighbours = [...(out.get(id) ?? []), ...(backlinks.get(id) ?? [])];
      for (const n of neighbours) {
        if (nodes.has(n) || nodes.size >= MAX_GRAPH_NODES) continue;
        nodes.set(n, d);
        if (!n.startsWith("missing:")) next.push(n);
      }
    }
    frontier = next;
  }
  for (const [id] of [...nodes]) {
    for (const tag of notes.get(id)?.tags ?? []) {
      if (nodes.size >= MAX_GRAPH_NODES) break;
      if (!nodes.has(`tag:${tag}`)) nodes.set(`tag:${tag}`, nodes.get(id) + 1);
    }
  }

  const links = [];
  for (const [id] of nodes) {
    for (const t of out.get(id) ?? [])
      if (nodes.has(t)) links.push({ source: id, target: t });
    for (const tag of notes.get(id)?.tags ?? [])
      if (nodes.has(`tag:${tag}`))
        links.push({ source: id, target: `tag:${tag}` });
  }
  return {
    center: centerPath,
    nodes: [...nodes].map(([id, d]) => ({
      id,
      depth: d,
      type: id.startsWith("tag:")
        ? "tag"
        : id.startsWith("missing:")
          ? "missing"
          : "note",
      label: id.startsWith("tag:")
        ? `#${id.slice(4)}`
        : id.startsWith("missing:")
          ? id.slice(8)
          : basename(id).replace(/\.md$/i, ""),
    })),
    links,
  };
}

/** Example questions built from the titles of the most recently changed notes in the vault. */
async function suggestQuestions() {
  const files = await vaultFiles();

  const dated = await Promise.all(
    files.map(async (path) => ({ path, mtime: (await stat(path)).mtimeMs })),
  );
  dated.sort((a, b) => b.mtime - a.mtime);

  const topics = [];
  for (const { path } of dated.slice(0, 15)) {
    const topic = await noteTopic(path);
    if (topic && !topics.includes(topic)) topics.push(topic);
    if (topics.length === 3) break;
  }
  const templates = [
    (t) => `What did I write about ${t}?`,
    (t) => `Summarize my notes on ${t}.`,
    (t) => `What are the key takeaways from ${t}?`,
  ];
  return topics.map((topic, i) => templates[i](topic));
}

/** A note's first # / ## heading (or its file name), cleaned up for use in a question. */
async function noteTopic(path) {
  try {
    const { body } = extractFrontmatter(await readFile(path, "utf8"));
    const heading = body.match(/^#{1,2}\s+(.+)$/m)?.[1];
    const raw =
      heading ?? basename(path).replace(/\.md$/i, "").replace(/[-_]+/g, " ");
    let topic = raw.replace(/[*_`#[\]]/g, "").trim();
    if (!topic || topic.length > 60) return null;
    // "Distributed systems" -> "distributed systems", but keep "CAP" or "TypeScript" as-is.
    if (/^[A-Z][a-z]+(\s|$)/.test(topic))
      topic = topic[0].toLowerCase() + topic.slice(1);
    return topic;
  } catch {
    return null;
  }
}

/** A plain file name ending in .md: no folders, no hidden files. */
function validNoteName(name) {
  return (
    typeof name === "string" &&
    name.length <= 200 &&
    /^[^/\\\0]+\.md$/i.test(name) &&
    !name.startsWith(".")
  );
}

/**
 * Save an uploaded note to <vault>/uploads/ and (re)index it, same as `make index` would.
 * Embeds before touching the store or disk, so a failed upload changes nothing.
 */
async function uploadNote(name, content) {
  const runtime = await getRuntime();
  const relativePath = `uploads/${name}`;
  const target = join(UPLOAD_DIR, name);

  const documentId = hashString(content);
  const chunks = chunkSections(
    documentId,
    relativePath,
    parseMarkdown(extractFrontmatter(content).body),
  );
  const vectors = chunks.length
    ? await runtime.provider.embed(
        chunks.map((c) => c.text),
        "document",
      )
    : [];

  // Rows are keyed by content hash, so a replaced note's old version must be removed explicitly.
  const previous = await readFile(target, "utf8").catch(() => null);
  if (previous !== null)
    await runtime.store.deleteByDocument(hashString(previous));
  await runtime.store.deleteByDocument(documentId);
  if (chunks.length) {
    await runtime.store.addChunks(
      chunks.map((chunk, i) => ({ chunk, vector: [...vectors[i]] })),
    );
  }
  await mkdir(UPLOAD_DIR, { recursive: true });
  await writeFile(target, content);
  return {
    path: relativePath,
    chunks: chunks.length,
    replaced: previous !== null,
  };
}

/** Uploaded notes, newest first. */
async function listNotes() {
  const entries = await readdir(UPLOAD_DIR, { withFileTypes: true }).catch(
    (err) => {
      if (err.code === "ENOENT") return [];
      throw err;
    },
  );
  const notes = await Promise.all(
    entries
      .filter((e) => e.isFile() && validNoteName(e.name))
      .map(async (e) => {
        const info = await stat(join(UPLOAD_DIR, e.name));
        return {
          name: e.name,
          bytes: info.size,
          modified: info.mtime.toISOString(),
        };
      }),
  );
  return notes.sort((a, b) => b.modified.localeCompare(a.modified));
}

/** Remove a note's chunks from the index, then the file. */
async function deleteNote(name) {
  const runtime = await getRuntime();
  const target = join(UPLOAD_DIR, name);
  const content = await readFile(target, "utf8");
  await runtime.store.deleteByDocument(hashString(content));
  await unlink(target);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Note name from /api/notes/<name>, validated like an upload name. */
function noteNameFrom(encoded) {
  let name;
  try {
    name = decodeURIComponent(encoded);
  } catch {
    throw new HttpError(400, "Invalid note name.");
  }
  if (!validNoteName(name)) throw new HttpError(400, "Invalid note name.");
  return name;
}

async function handleUpload(req, res, rlog) {
  let body;
  try {
    body = await readJson(req, MAX_UPLOAD + 4096);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  if (!validNoteName(body?.name))
    throw new HttpError(
      400,
      "Only .md files with a plain file name can be uploaded.",
    );
  if (typeof body.content !== "string" || body.content.trim() === "")
    throw new HttpError(400, "The file is empty.");
  const t = performance.now();
  const result = await uploadNote(body.name, body.content);
  rlog.info("note indexed", { ...result, ms: since(t) });
  sendJson(res, 200, result);
}

async function handleNote(req, res, rlog, name) {
  try {
    if (req.method === "GET") {
      const content = await readFile(join(UPLOAD_DIR, name), "utf8");
      return sendJson(res, 200, { name, content });
    }
    if (req.method === "DELETE") {
      const t = performance.now();
      await deleteNote(name);
      rlog.info("note deleted", { path: `uploads/${name}`, ms: since(t) });
      return sendJson(res, 200, { name, deleted: true });
    }
  } catch (err) {
    if (err.code === "ENOENT") throw new HttpError(404, "Note not found.");
    throw err;
  }
  throw new HttpError(405, "Method not allowed.");
}

async function handleAsk(req, res, rlog) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  if (!validHistory(body?.history)) throw new HttpError(400, "Invalid history");
  const mode = body.mode ?? "default";
  if (!Object.hasOwn(MODES, mode)) throw new HttpError(400, "Invalid mode");
  if (body.chatId != null && !CHAT_ID.test(body.chatId))
    throw new HttpError(400, "Invalid chat id");
  const chatId = body.chatId ?? randomUUID();

  // The browser's Stop button closes the request; abort Claude's stream when that happens.
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });

  // NDJSON stream: one event object per line.
  res.writeHead(200, {
    "content-type": "application/x-ndjson; charset=utf-8",
    "cache-control": "no-cache",
  });
  // The turn as the chat history keeps it: what the browser was shown, minus thinking.
  const turn = {
    at: new Date().toISOString(),
    mode,
    question: body.history.at(-1).content,
    answer: "",
    sources: [],
    steps: [],
    clarify: null,
  };
  const send = (event) => {
    if (event.type === "text") turn.answer += event.text;
    else if (event.type === "sources") turn.sources.push(...event.sources);
    else if (event.type === "search" || event.type === "read")
      turn.steps.push(event);
    else if (event.type === "clarify")
      turn.clarify = { question: event.question, options: event.options };
    if (!res.destroyed) res.write(JSON.stringify(event) + "\n");
  };
  // Saves what was answered so far, also when the user pressed Stop. Failed turns aren't kept.
  const save = async () => {
    if (!turn.answer && !turn.clarify) return;
    try {
      await saveTurn(chatId, turn);
    } catch (err) {
      rlog.error("chat save failed", { err });
    }
  };
  send({ type: "chat", id: chatId });
  try {
    await ask(body.history, send, rlog, controller.signal, mode);
  } catch (e) {
    if (controller.signal.aborted) {
      rlog.info("ask stopped by client");
      await save();
      return;
    }
    rlog.error("ask failed", { err: e });
    recordAnswer({
      ok: false,
      mode,
      error: e?.status ? `HTTP ${e.status}` : (e?.name ?? "Error"),
    });
    send({
      type: "error",
      message: e instanceof Error ? e.message : String(e),
    });
  }
  await save();
  send({ type: "done" });
  res.end();
}

/** /api/chats/<id>: open, rename (PATCH {title}) or delete one chat. */
async function handleChat(req, res, rlog, id) {
  if (!CHAT_ID.test(id)) throw new HttpError(400, "Invalid chat id.");
  try {
    if (req.method === "GET") return sendJson(res, 200, await readChat(id));
    if (req.method === "DELETE") {
      await unlink(chatFile(id));
      rlog.info("chat deleted");
      return sendJson(res, 200, { id, deleted: true });
    }
    if (req.method === "PATCH") {
      let body;
      try {
        body = await readJson(req);
      } catch (e) {
        throw new HttpError(400, e.message);
      }
      const title = typeof body?.title === "string" ? body.title.trim() : "";
      if (!title || title.length > 120)
        throw new HttpError(400, "A title needs 1 to 120 characters.");
      await withChat(id, async () => {
        const chat = await readChat(id);
        chat.title = title;
        await writeChat(chat);
      });
      return sendJson(res, 200, { id, title });
    }
  } catch (err) {
    if (err.code === "ENOENT") throw new HttpError(404, "Chat not found.");
    throw err;
  }
  throw new HttpError(405, "Method not allowed.");
}

/** Status pill data: where it runs, models, index size, uptime, recent answer timings. */
async function health() {
  let chunks = null;
  let embeddingModel =
    profile.embedding?.model ?? process.env.EMBEDDING_MODEL ?? null;
  try {
    const runtime = await getRuntime();
    chunks = await runtime.store.countRows();
    embeddingModel = runtime.provider.model;
  } catch {
    // runtime not ready (e.g. bad embedding key): report what we can
  }
  const ok = recentAnswers.filter((a) => a.ok);
  const last = recentAnswers.at(-1) ?? null;
  return {
    onSprite: ON_SPRITE,
    host: hostname(),
    uptimeS: Math.round((Date.now() - STARTED_AT) / 1000),
    node: process.version,
    claude: {
      model: MODEL,
      via: ON_SPRITE ? "Sprites Anthropic connector" : "local credentials",
    },
    embedding: { model: embeddingModel, ownKey: Boolean(profile.embedding) },
    index: { chunks },
    answers: {
      count: recentAnswers.length,
      failed: recentAnswers.length - ok.length,
      medianMs: median(ok.map((a) => a.ms)),
      medianFirstTokenMs: median(ok.map((a) => a.firstTokenMs)),
      last: last && { at: last.at, ok: last.ok, error: last.error ?? null },
    },
  };
}

/** How a vault can be organized: the profile page's choices, as the agent reads them. */
const VAULT_HABITS = {
  topics: "folders by topic",
  single: "everything in one folder",
  dated: "daily or dated notes",
  links: "notes link to each other with [[wikilinks]]",
  tags: "#tags",
  index: "a start-here note that lists the others",
};

/** What the agent knows about the user, appended to the system prompt. */
function profilePrompt() {
  const parts = [
    profile.name && `Name: ${profile.name}`,
    profile.about && `About them: ${profile.about}`,
    profile.vaultHabits?.length &&
      `How their notes are organized: ${profile.vaultHabits.map((h) => VAULT_HABITS[h]).join("; ")}`,
    profile.vaultNotes && `More about their notes: ${profile.vaultNotes}`,
  ].filter(Boolean);
  return parts.length
    ? `\n\nAbout the user (from their profile; use it to personalize, address them by name when natural):\n<profile>\n${parts.join("\n")}\n</profile>`
    : "";
}

/** The profile as the browser sees it: everything except the key, which is reduced to a hint. */
function publicProfile() {
  const { embedding, ...rest } = profile;
  return {
    ...rest,
    embedding: {
      own: Boolean(embedding),
      baseUrl: embedding?.baseUrl ?? process.env.EMBEDDING_BASE_URL ?? "",
      model: embedding?.model ?? process.env.EMBEDDING_MODEL ?? "",
      keyHint: embedding ? `…${embedding.apiKey.slice(-4)}` : null,
    },
  };
}

const AVATAR = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const textField = (v, max) => typeof v === "string" && v.length <= max;

/** Validate own-key embedding settings; an empty key means "keep the saved one". */
function ownEmbedding(e) {
  const apiKey =
    (typeof e?.apiKey === "string" && e.apiKey.trim()) ||
    profile.embedding?.apiKey;
  let url;
  try {
    url = new URL(e?.baseUrl);
  } catch {
    throw new HttpError(400, "The embedding base URL isn't a valid URL.");
  }
  if (
    !/^https?:$/.test(url.protocol) ||
    !textField(e.model, 200) ||
    !e.model.trim()
  )
    throw new HttpError(400, "Enter an http(s) base URL and a model name.");
  if (!textField(apiKey, 500) || !apiKey)
    throw new HttpError(400, "Enter your embedding API key.");
  return { baseUrl: e.baseUrl.trim(), model: e.model.trim(), apiKey };
}

/** "Test connection": one small embedding request with the given settings; nothing is saved. */
async function handleEmbeddingTest(req, res, rlog) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  const embedding = ownEmbedding(body);
  const t = performance.now();
  try {
    const provider = createOpenAICompatibleEmbedding(embedding);
    const dimensions = await probeDimensions(provider);
    rlog.info("embedding test passed", { dimensions, ms: since(t) });
    sendJson(res, 200, {
      ok: true,
      model: embedding.model,
      dimensions,
      ms: since(t),
    });
  } catch (err) {
    rlog.warn("embedding test failed", { err });
    throw new HttpError(400, `Connection failed: ${err.message}`);
  }
}

async function handleProfile(req, res, rlog) {
  if (req.method === "GET") return sendJson(res, 200, publicProfile());
  if (req.method !== "PUT") throw new HttpError(405, "Method not allowed.");
  let body;
  try {
    body = await readJson(req, 512 * 1024);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  if (
    !textField(body?.name, 80) ||
    !textField(body.about, 1000) ||
    !textField(body.vaultNotes, 2000)
  )
    throw new HttpError(400, "Name, about, or vault notes are too long.");
  if (!body.name.trim()) throw new HttpError(400, "Your name is required.");
  const habits = body.vaultHabits ?? [];
  if (
    !Array.isArray(habits) ||
    !habits.every(
      (h) => typeof h === "string" && Object.hasOwn(VAULT_HABITS, h),
    )
  )
    throw new HttpError(400, "Unknown note organization choice.");
  if (
    body.avatar !== null &&
    !(textField(body.avatar, 300_000) && AVATAR.test(body.avatar))
  )
    throw new HttpError(400, "The photo must be a PNG, JPEG, or WebP image.");

  // Embedding (BYOK): "env" = use .env; "own" = baseUrl + model + key (key optional if unchanged).
  let embedding = profile.embedding;
  const e = body.embedding;
  if (e?.use === "env") {
    embedding = null;
  } else if (e?.use === "own") {
    embedding = ownEmbedding(e);
  }

  // A changed key or model is checked before saving: the probe makes one small embedding call.
  const embeddingChanged =
    JSON.stringify(embedding) !== JSON.stringify(profile.embedding);
  let next;
  if (embeddingChanged) {
    try {
      next = metered(await bootstrapRag({ env: ragEnv(embedding) }));
    } catch (err) {
      rlog.warn("embedding check failed", { err });
      throw new HttpError(400, `Embedding check failed: ${err.message}`);
    }
  }

  profile = {
    name: body.name.trim(),
    about: body.about.trim(),
    vaultNotes: body.vaultNotes.trim(),
    vaultHabits: [...new Set(habits)],
    avatar: body.avatar,
    embedding,
  };
  await writeJsonAtomic(PROFILE_PATH, profile, 2);
  if (next) {
    runtimePromise = Promise.resolve(next); // new provider (and per-model table) from now on
    log.info("embedding settings changed", {
      own: Boolean(embedding),
      embeddingModel: next.provider.model,
      dimensions: next.dimensions,
    });
  }
  rlog.info("profile saved", { embeddingChanged });
  sendJson(res, 200, publicProfile());
}

async function route(req, res, rlog) {
  const { pathname } = new URL(req.url, "http://localhost");

  if (req.method === "GET" && staticFiles.has(pathname)) {
    const file = staticFiles.get(pathname);
    res.writeHead(200, {
      "content-type": CONTENT_TYPES[extname(file)],
      "cache-control": "no-cache",
    });
    return res.end(await readFile(file));
  }
  if (
    (pathname === "/profile" || pathname === "/usage") &&
    req.method === "GET"
  ) {
    res.writeHead(200, {
      "content-type": CONTENT_TYPES[".html"],
      "cache-control": "no-cache",
    });
    return res.end(
      await readFile(join(PUBLIC_DIR, `${pathname.slice(1)}.html`)),
    );
  }
  if (pathname === "/api/usage" && req.method === "GET") {
    const range = Number(
      new URL(req.url, "http://localhost").searchParams.get("days"),
    );
    return sendJson(
      res,
      200,
      usageReport([7, 30, 90].includes(range) ? range : 30),
    );
  }
  if (pathname === "/api/health" && req.method === "GET")
    return sendJson(res, 200, await health());
  if (pathname === "/api/profile") return handleProfile(req, res, rlog);
  if (pathname === "/api/profile/embedding-test" && req.method === "POST")
    return handleEmbeddingTest(req, res, rlog);
  if (pathname === "/api/ask" && req.method === "POST")
    return handleAsk(req, res, rlog);
  if (pathname === "/api/graph" && req.method === "GET") {
    const params = new URL(req.url, "http://localhost").searchParams;
    const path = params.get("path") ?? "";
    const depth = params.get("depth") === "2" ? 2 : 1;
    // Only paths found in the vault walk are used, so this can't read outside the vault.
    const graph = path.length <= 500 ? await noteGraph(path, depth) : null;
    if (!graph) throw new HttpError(404, "Note not found in the vault.");
    return sendJson(res, 200, graph);
  }
  if (pathname === "/api/suggestions" && req.method === "GET")
    return sendJson(res, 200, { questions: await suggestQuestions() });
  if (pathname === "/api/status" && req.method === "GET") {
    // Used by the onboarding: no notes in the vault means a first-time user
    // (the index can outlive the notes, e.g. after `make demo` on another vault).
    const runtime = await getRuntime();
    return sendJson(res, 200, {
      chunks: await runtime.store.countRows(),
      notes: (await vaultFiles()).length,
    });
  }
  if (pathname === "/api/notes") {
    if (req.method === "GET")
      return sendJson(res, 200, { notes: await listNotes() });
    if (req.method === "POST") return handleUpload(req, res, rlog);
    throw new HttpError(405, "Method not allowed.");
  }
  if (pathname === "/api/chats" && req.method === "GET")
    return sendJson(res, 200, { chats: await listChats() });
  const chatMatch = pathname.match(/^\/api\/chats\/([^/]+)$/);
  if (chatMatch) return handleChat(req, res, rlog, chatMatch[1]);
  const match = pathname.match(/^\/api\/notes\/([^/]+)$/);
  if (match) return handleNote(req, res, rlog, noteNameFrom(match[1]));
  throw new HttpError(404, "Not found.");
}

async function handle(req, res, rlog) {
  try {
    await route(req, res, rlog);
  } catch (err) {
    if (res.headersSent) throw err;
    if (err instanceof HttpError) {
      if (err.status !== 404)
        rlog.warn("rejected", { status: err.status, reason: err.message });
      return sendJson(res, err.status, { error: err.message });
    }
    rlog.error("request failed", { path: req.url, err });
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

http
  .createServer((req, res) => {
    const reqId = randomUUID().slice(0, 8);
    const rlog = log.child({ reqId });
    const started = performance.now();
    res.on("finish", () =>
      rlog.info("request", {
        method: req.method,
        path: req.url,
        status: res.statusCode,
        ms: since(started),
      }),
    );
    res.on("close", () => {
      if (!res.writableFinished)
        rlog.warn("client disconnected", { path: req.url, ms: since(started) });
    });
    handle(req, res, rlog).catch((err) => {
      rlog.error("unhandled request error", { err });
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  })
  .on("error", (err) => {
    log.error("server error", { err });
    process.exit(1);
  })
  .listen(PORT, "0.0.0.0", () =>
    log.info("listening", {
      port: PORT,
      model: MODEL,
      vaultDir: VAULT_DIR,
      logLevel: process.env.LOG_LEVEL ?? "info",
    }),
  );
