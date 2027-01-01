// Test doubles for the two services the app calls, plus a way to run the real server against them.
// Nothing leaves the machine: no OpenRouter, no Anthropic, no real vault or index.
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const DIMENSIONS = 8;

/** Same text, same vector; different texts, different vectors. */
function fakeVector(text) {
  const v = Array.from({ length: DIMENSIONS }, (_, i) => 1 + i / 10);
  for (let i = 0; i < text.length; i++)
    v[i % DIMENSIONS] += (text.charCodeAt(i) % 31) / 31;
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
}

const sse = (res, events) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of events)
    res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
};

/** A streamed Claude reply: either text, or one tool call. */
function claudeEvents({ text, tool }) {
  const block = tool
    ? { type: "tool_use", id: "toolu_test_1", name: tool.name, input: {} }
    : { type: "text", text: "" };
  const delta = tool
    ? { type: "input_json_delta", partial_json: JSON.stringify(tool.input) }
    : { type: "text_delta", text };
  return [
    {
      type: "message_start",
      message: {
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-6",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: {
        stop_reason: tool ? "tool_use" : "end_turn",
        stop_sequence: null,
      },
      usage: { output_tokens: 5 },
    },
    { type: "message_stop" },
  ];
}

export const ANSWER = "Eventual consistency is in your notes [1].";
export const ANSWER_AFTER_SEARCH = "After searching again: see [1].";

/**
 * Fake embeddings (OpenAI-shaped /embeddings) and fake Claude (/v1/messages, streamed).
 * Claude's reply depends on the question: "SEARCH_MORE" -> search_notes call,
 * "ASK_ME" -> ask_user call, "READ_NOTE" -> read_note call for b.md, "FAIL" -> HTTP 400,
 * anything else -> ANSWER.
 */
export async function startUpstream() {
  const claudeRequests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const { pathname } = new URL(req.url, "http://x");

    if (pathname.endsWith("/embeddings")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          data: body.input.map((t, index) => ({
            index,
            embedding: fakeVector(t),
          })),
        }),
      );
    }
    if (pathname.startsWith("/v1/messages")) {
      claudeRequests.push(body);
      const last = body.messages.at(-1);
      if (
        Array.isArray(last.content) &&
        last.content.some((b) => b.type === "tool_result")
      )
        return sse(res, claudeEvents({ text: ANSWER_AFTER_SEARCH }));
      const question = String(last.content);
      if (question.includes("FAIL")) {
        res.writeHead(400, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            type: "error",
            error: { type: "invalid_request_error", message: "test failure" },
          }),
        );
      }
      if (question.includes("SEARCH_MORE"))
        return sse(
          res,
          claudeEvents({
            tool: { name: "search_notes", input: { query: "more detail" } },
          }),
        );
      if (question.includes("READ_NOTE"))
        return sse(
          res,
          claudeEvents({ tool: { name: "read_note", input: { note: "b" } } }),
        );
      if (question.includes("ASK_ME"))
        return sse(
          res,
          claudeEvents({
            tool: {
              name: "ask_user",
              input: { question: "Which one?", options: ["A", "B"] },
            },
          }),
        );
      return sse(res, claudeEvents({ text: ANSWER }));
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    claudeRequests,
    close: () => new Promise((r) => server.close(r)),
  };
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });

/** Run server.mjs on a free port with a temp vault, index and profile. */
export async function startApp(upstreamUrl, vaultFiles = {}) {
  const dir = await mkdtemp(join(tmpdir(), "ke-hackmas-test-"));
  const vault = join(dir, "vault");
  for (const [path, content] of Object.entries(vaultFiles)) {
    await mkdir(dirname(join(vault, path)), { recursive: true });
    await writeFile(join(vault, path), content);
  }
  await mkdir(vault, { recursive: true });

  const port = await freePort();
  const env = {
    PATH: process.env.PATH,
    HOME: dir, // keeps the SDK away from the developer's own config
    NODE_ENV: "test",
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? "error",
    PORT: String(port),
    VAULT_PATH: vault,
    PROFILE_PATH: join(dir, "data", "profile.json"),
    LANCEDB_PATH: join(dir, "lancedb"),
    EMBEDDING_BASE_URL: `${upstreamUrl}/api/v1`,
    EMBEDDING_API_KEY: "test-embedding-key",
    EMBEDDING_MODEL: "test/embedding",
    ANTHROPIC_BASE_URL: upstreamUrl,
    ANTHROPIC_API_KEY: "test-anthropic-key",
  };
  const child = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, env });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited:\n${output}`);
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline)
      throw new Error(`server did not start:\n${output}`);
    await new Promise((r) => setTimeout(r, 100));
  }

  return {
    url,
    dir,
    vault,
    profilePath: env.PROFILE_PATH,
    output: () => output,
    /** Stops with SIGTERM, like a service restart. `keep` leaves the temp dir to inspect. */
    async stop({ keep = false } = {}) {
      child.kill();
      await new Promise((r) =>
        child.exitCode !== null ? r() : child.once("exit", r),
      );
      if (!keep) await rm(dir, { recursive: true, force: true });
    },
  };
}

/** POST /api/ask and collect the NDJSON events (the first one names the chat). */
export async function ask(url, history, mode, chatId) {
  const res = await fetch(`${url}/api/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ history, ...(mode && { mode }), chatId }),
  });
  if (!res.ok) return { status: res.status, body: await res.json() };
  const text = await res.text();
  return {
    status: res.status,
    events: text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line)),
  };
}
