// Web chat over the vault: search with knowledge-engine, answer with Claude
// through the Fly.io Sprites connector (ANTHROPIC_BASE_URL + placeholder key from .env).
import http from "node:http";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, extname, join, relative, resolve, sep } from "node:path";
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
import { log } from "./logger.mjs";

const PORT = Number(process.env.PORT ?? 8080);
const MODEL = "claude-opus-5-6";
const TOP_K = 6;
const MAX_BODY = 256 * 1024;
const MAX_UPLOAD = 2 * 1024 * 1024; // per note
const MAX_TURNS = 20;
const MAX_SEARCHES = 4; // extra searches Claude may run per question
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

function getRuntime() {
  runtimePromise ??= (async () => {
    const started = performance.now();
    const rt = await bootstrapRag();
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
  for (const { chunk } of hits) {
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
    };
    seen.set(chunk.id, source.n);
    sources.push(source);
    fresh.push(source);
  }
  return { fresh, repeats };
}

/**
 * Answer one question as a small agent loop: search once up front, then let Claude call
 * search_notes for more (up to MAX_SEARCHES) before it writes the answer.
 * Streams NDJSON events: sources, search, text, error.
 */
async function ask(history, send, rlog, signal) {
  const started = performance.now();
  const runtime = await getRuntime();
  const question = history.at(-1).content;
  const sources = [];
  const seen = new Map();

  const first = await searchNotes(runtime, question, sources, seen);
  send({ type: "sources", sources: first.fresh });
  // Question and query text stay out of the logs; lengths are enough to debug with.
  rlog.debug("retrieved", {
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

  let searches = 0;
  async function runTool(block) {
    const reply = (content, isError = false) => ({
      type: "tool_result",
      tool_use_id: block.id,
      content,
      ...(isError && { is_error: true }),
    });
    // Streamed tool input isn't validated by the API (eager_input_streaming), so check it here.
    const query = block.input?.query;
    if (
      block.name !== SEARCH_TOOL.name ||
      typeof query !== "string" ||
      !query.trim() ||
      query.length > 500
    )
      return reply(
        "Invalid input: expected { query: non-empty string }.",
        true,
      );
    if (searches >= MAX_SEARCHES)
      return reply(
        "Search limit reached for this question. Answer now with the excerpts you have.",
      );
    searches++;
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

  const claudeStarted = performance.now();
  let firstTokenMs;
  let inputTokens = 0;
  let outputTokens = 0;
  let final;
  // One more turn than searches, so Claude can always answer after its last search.
  for (let turn = 0; turn <= MAX_SEARCHES + 1; turn++) {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 64000,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SYSTEM,
        tools: [SEARCH_TOOL],
        messages,
      },
      { signal },
    );
    for await (const event of stream) {
      if (
        event.type === "content_block_delta" &&
        event.delta.type === "text_delta"
      ) {
        firstTokenMs ??= since(claudeStarted);
        send({ type: "text", text: event.delta.text });
      }
    }
    final = await stream.finalMessage();
    inputTokens += final.usage.input_tokens;
    outputTokens += final.usage.output_tokens;
    // Run tools only on a tool_use stop (a refusal or fallback can leave a partial call behind).
    if (final.stop_reason !== "tool_use") break;
    messages.push({ role: "assistant", content: final.content }); // unchanged: keeps thinking blocks valid
    const results = [];
    for (const block of final.content)
      if (block.type === "tool_use") results.push(await runTool(block));
    messages.push({ role: "user", content: results });
  }

  const fields = {
    model: final.model, // differs from MODEL when a fallback answered
    stopReason: final.stop_reason,
    turns: history.length,
    searches,
    sources: sources.length,
    inputTokens,
    outputTokens,
    firstTokenMs,
    ms: since(started),
  };
  if (final.stop_reason === "refusal") {
    rlog.warn("answer refused", fields);
    send({ type: "error", message: "Claude declined to answer this one." });
  } else if (final.stop_reason === "schema_enforcement_failed") {
    rlog.warn("answer failed schema", fields);
    send({ type: "error", message: "Something went wrong. Please ask again." });
  } else if (final.stop_reason === "tool_use") {
    rlog.warn("too many searches", fields);
    send({ type: "error", message: "Stopped after too many searches." });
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
  const send = (event) => {
    if (!res.destroyed) res.write(JSON.stringify(event) + "\n");
  };
  try {
    await ask(body.history, send, rlog, controller.signal);
  } catch (e) {
    if (controller.signal.aborted) {
      rlog.info("ask stopped by client");
      return;
    }
    rlog.error("ask failed", { err: e });
    send({
      type: "error",
      message: e instanceof Error ? e.message : String(e),
    });
  }
  send({ type: "done" });
  res.end();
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
    // Used by the onboarding: an empty index means a first-time user.
    const runtime = await getRuntime();
    return sendJson(res, 200, { chunks: await runtime.store.countRows() });
  }
  if (pathname === "/api/notes") {
    if (req.method === "GET")
      return sendJson(res, 200, { notes: await listNotes() });
    if (req.method === "POST") return handleUpload(req, res, rlog);
    throw new HttpError(405, "Method not allowed.");
  }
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
