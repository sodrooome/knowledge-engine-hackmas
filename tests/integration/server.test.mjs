// End-to-end over HTTP: the real server.mjs, a temp vault and LanceDB index, and fake
// embedding + Claude services (see helpers.mjs). Tests run in order and share one server.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  ANSWER,
  ANSWER_AFTER_SEARCH,
  DIMENSIONS,
  ask,
  startApp,
  startUpstream,
} from "./helpers.mjs";

const VAULT = {
  "a.md":
    "---\ntags: [systems]\n---\n# Alpha\n\nSee [[b]] and [[Ghost Note|a ghost]]. #inline-tag\n\n```\n[[not-a-link]]\n```\n",
  "b.md": "# Beta\n\nBack to [[a#Alpha]].\n",
  "c.md": "# Gamma\n\nAlso links to [[b]].\n",
  ".obsidian/hidden.md": "[[a]] should never show up.\n",
};
const NOTE =
  "# Consistency\n\nEventual consistency means replicas converge over time.\n";

const CHAT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let upstream;
let app;
const api = (path, init) => fetch(`${app.url}${path}`, init);
const json = (method, body) => ({
  method,
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const upload = (name, content) =>
  api("/api/notes", json("POST", { name, content }));

before(async () => {
  upstream = await startUpstream();
  app = await startApp(upstream.url, VAULT);
});
after(async () => {
  await app?.stop();
  await upstream?.close();
});

describe("static files", () => {
  test("serves the app pages and assets", async () => {
    for (const [path, type] of [
      ["/", "text/html"],
      ["/profile", "text/html"],
      ["/styles.css", "text/css"],
      ["/js/main.js", "text/javascript"],
    ]) {
      const res = await api(path);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get("content-type"), new RegExp(type), path);
    }
  });

  test("serves nothing outside public/", async () => {
    for (const path of [
      "/server.mjs",
      "/.env",
      "/package.json",
      "/%2e%2e/server.mjs",
    ])
      assert.equal((await api(path)).status, 404, path);
  });

  test("unknown API routes and methods are rejected", async () => {
    assert.equal((await api("/api/nope")).status, 404);
    assert.equal((await api("/api/notes", { method: "DELETE" })).status, 405);
    assert.equal((await api("/api/profile", { method: "POST" })).status, 405);
  });
});

describe("link graph", () => {
  test("depth 1: links, backlinks, missing notes and tags", async () => {
    const res = await api("/api/graph?path=a.md");
    assert.equal(res.status, 200);
    const graph = await res.json();
    const byId = Object.fromEntries(graph.nodes.map((n) => [n.id, n]));

    assert.equal(graph.center, "a.md");
    assert.equal(byId["a.md"].depth, 0);
    assert.deepEqual(byId["b.md"], {
      id: "b.md",
      depth: 1,
      type: "note",
      label: "b",
    });
    assert.equal(byId["missing:ghost note"].type, "missing");
    assert.equal(byId["tag:systems"].label, "#systems"); // frontmatter tag
    assert.equal(byId["tag:inline-tag"].type, "tag"); // inline tag
    assert.equal(byId["c.md"], undefined, "c.md is two hops away");
    assert.equal(
      byId["missing:not-a-link"],
      undefined,
      "links in code blocks are ignored",
    );
    assert.ok(
      !graph.nodes.some((n) => n.id.includes("hidden")),
      "hidden folders are skipped",
    );

    const has = (source, target) =>
      graph.links.some((l) => l.source === source && l.target === target);
    assert.ok(has("a.md", "b.md"));
    assert.ok(has("b.md", "a.md"), "[[a#Alpha]] resolves to a.md");
  });

  test("depth 2 reaches notes linking to neighbours", async () => {
    const graph = await (await api("/api/graph?path=a.md&depth=2")).json();
    assert.equal(graph.nodes.find((n) => n.id === "c.md")?.depth, 2);
  });

  test("unknown or outside paths are 404", async () => {
    for (const path of ["nope.md", "../server.mjs", ".obsidian/hidden.md", ""])
      assert.equal(
        (await api(`/api/graph?path=${encodeURIComponent(path)}`)).status,
        404,
        path,
      );
  });
});

test("suggestions are built from note headings", async () => {
  const { questions } = await (await api("/api/suggestions")).json();
  assert.ok(questions.length >= 1 && questions.length <= 3);
  assert.ok(
    questions.some((q) => /alpha|beta|gamma/.test(q)),
    questions.join(" | "),
  );
});

describe("notes", () => {
  test("status counts index chunks and vault notes separately", async () => {
    // The seeded vault isn't indexed: 3 notes (.obsidian is skipped), 0 chunks.
    assert.deepEqual(await (await api("/api/status")).json(), {
      chunks: 0,
      notes: 3,
    });
    assert.deepEqual(await (await api("/api/notes")).json(), { notes: [] });
  });

  test("upload, list, read, replace and delete a note", async () => {
    let res = await upload("fresh.md", "# Fresh\n\nSome text about caching.\n");
    assert.equal(res.status, 200);
    const uploaded = await res.json();
    assert.equal(uploaded.path, "uploads/fresh.md");
    assert.equal(uploaded.replaced, false);
    assert.ok(uploaded.chunks >= 1);
    const { chunks, notes: noteCount } = await (
      await api("/api/status")
    ).json();
    assert.equal(chunks, uploaded.chunks);
    assert.equal(noteCount, 4, "the 3 seeded notes plus the upload");

    const { notes } = await (await api("/api/notes")).json();
    assert.deepEqual(
      notes.map((n) => n.name),
      ["fresh.md"],
    );

    const note = await (await api("/api/notes/fresh.md")).json();
    assert.equal(note.content, "# Fresh\n\nSome text about caching.\n");

    res = await upload("fresh.md", "# Fresh\n\nRewritten.\n");
    const replaced = await res.json();
    assert.equal(replaced.replaced, true);
    assert.equal(
      (await (await api("/api/status")).json()).chunks,
      replaced.chunks,
      "the old version's chunks are removed",
    );

    res = await api("/api/notes/fresh.md", { method: "DELETE" });
    assert.deepEqual(await res.json(), { name: "fresh.md", deleted: true });
    assert.deepEqual(await (await api("/api/status")).json(), {
      chunks: 0,
      notes: 3,
    });
    assert.equal((await api("/api/notes/fresh.md")).status, 404);
    assert.equal(
      (await api("/api/notes/fresh.md", { method: "DELETE" })).status,
      404,
    );
  });

  test("rejects unsafe names and empty files", async () => {
    for (const name of [
      "../escape.md",
      "sub/dir.md",
      ".hidden.md",
      "notes.txt",
      "",
      42,
    ])
      assert.equal((await upload(name, "# x")).status, 400, String(name));
    assert.equal((await upload("empty.md", "   ")).status, 400);
    assert.equal(
      (await api("/api/notes", json("POST", "{not json"))).status,
      400,
    );
    for (const path of ["..%2Fserver.mjs", "..%5Cserver.md", "%E0%A4%A.md"])
      assert.equal((await api(`/api/notes/${path}`)).status, 400, path);
  });
});

describe("profile", () => {
  const valid = {
    name: "Tester",
    about: "Writes tests",
    vaultNotes: "PARA",
    vaultHabits: ["topics", "links"],
    avatar: null,
  };

  test("starts empty and uses the server's embedding settings", async () => {
    const profile = await (await api("/api/profile")).json();
    assert.equal(profile.name, "");
    assert.equal(profile.embedding.own, false);
    assert.equal(profile.embedding.model, "test/embedding");
    assert.equal(profile.embedding.keyHint, null);
  });

  test("validates the fields", async () => {
    const put = (body) => api("/api/profile", json("PUT", body));
    for (const vaultHabits of [["topics", "nope"], "topics", [42]])
      assert.equal(
        (await put({ ...valid, vaultHabits })).status,
        400,
        JSON.stringify(vaultHabits),
      );
    assert.equal((await put({ ...valid, name: "  " })).status, 400);
    assert.equal((await put({ ...valid, name: "x".repeat(81) })).status, 400);
    assert.equal((await put({ ...valid, about: undefined })).status, 400);
    assert.equal(
      (await put({ ...valid, avatar: "data:image/svg+xml;base64,PHN2Zz4=" }))
        .status,
      400,
      "SVG avatars could carry scripts",
    );
    assert.equal(
      (
        await put({
          ...valid,
          embedding: {
            use: "own",
            baseUrl: "ftp://x",
            model: "m",
            apiKey: "k",
          },
        })
      ).status,
      400,
    );
  });

  test("saves, and keeps the file private to its owner", async () => {
    const res = await api(
      "/api/profile",
      json("PUT", { ...valid, avatar: "data:image/png;base64,iVBORw0KGgo=" }),
    );
    assert.equal(res.status, 200);
    const profile = await res.json();
    assert.equal(profile.name, "Tester");
    assert.deepEqual(profile.vaultHabits, ["topics", "links"]);
    assert.equal(profile.avatar, "data:image/png;base64,iVBORw0KGgo=");
    assert.equal((await stat(app.profilePath)).mode & 0o777, 0o600);
  });

  test("an own embedding key is checked, saved, and never sent back", async () => {
    const key = "sk-own-secret-9876";
    const res = await api(
      "/api/profile",
      json("PUT", {
        ...valid,
        embedding: {
          use: "own",
          baseUrl: `${upstream.url}/api/v1`,
          model: "own/model",
          apiKey: key,
        },
      }),
    );
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes(key), "the key must not reach the browser");
    const { embedding } = JSON.parse(text);
    assert.deepEqual(embedding, {
      own: true,
      baseUrl: `${upstream.url}/api/v1`,
      model: "own/model",
      keyHint: "…9876",
    });
    assert.ok(!(await (await api("/api/profile")).text()).includes(key));
    assert.ok(!(await (await api("/api/health")).text()).includes(key));

    // back to the server's settings for the rest of the suite
    const back = await api(
      "/api/profile",
      json("PUT", { ...valid, embedding: { use: "env" } }),
    );
    assert.equal((await back.json()).embedding.own, false);
  });

  test("an unreachable embedding service is refused before saving", async () => {
    const res = await api(
      "/api/profile",
      json("PUT", {
        ...valid,
        embedding: {
          use: "own",
          baseUrl: "http://127.0.0.1:9/v1",
          model: "m",
          apiKey: "k",
        },
      }),
    );
    assert.equal(res.status, 400);
    assert.equal(
      (await (await api("/api/profile")).json()).embedding.own,
      false,
    );
  });

  test("test connection probes without saving", async () => {
    let res = await api(
      "/api/profile/embedding-test",
      json("POST", {
        baseUrl: `${upstream.url}/api/v1`,
        model: "probe/model",
        apiKey: "k",
      }),
    );
    assert.equal(res.status, 200);
    const result = await res.json();
    assert.equal(result.ok, true);
    assert.equal(result.dimensions, DIMENSIONS);

    res = await api(
      "/api/profile/embedding-test",
      json("POST", { baseUrl: "not a url", model: "m", apiKey: "k" }),
    );
    assert.equal(res.status, 400);
    assert.equal(
      (await (await api("/api/profile")).json()).embedding.model,
      "test/embedding",
    );
  });
});

describe("ask", () => {
  before(async () => {
    assert.equal((await upload("consistency.md", NOTE)).status, 200);
  });

  test("rejects invalid requests before calling Claude", async () => {
    const calls = upstream.claudeRequests.length;
    const user = { role: "user", content: "hi" };
    for (const [history, mode] of [
      [[], undefined],
      [[{ role: "assistant", content: "hi" }], undefined],
      [[{ role: "user", content: "  " }], undefined],
      [[{ role: "system", content: "hi" }], undefined],
      [Array(41).fill(user), undefined],
      [[user], "turbo"],
      [[user], "__proto__"],
    ])
      assert.equal(
        (await ask(app.url, history, mode)).status,
        400,
        JSON.stringify(mode),
      );
    assert.equal((await api("/api/ask", json("POST", "{oops"))).status, 400);
    assert.equal(upstream.claudeRequests.length, calls);
  });

  test("default mode: chat id, sources, then the streamed answer", async () => {
    const { status, events } = await ask(app.url, [
      { role: "user", content: "What do I know about eventual consistency?" },
    ]);
    assert.equal(status, 200);
    assert.equal(events[0].type, "chat");
    assert.match(events[0].id, CHAT_ID);
    assert.equal(events[1].type, "sources");
    assert.equal(events[1].sources[0].n, 1);
    assert.equal(events[1].sources[0].path, "uploads/consistency.md");
    for (const source of events[1].sources)
      assert.equal(typeof source.distance, "number", "for closest-first order");
    const request0 = upstream.claudeRequests.at(-1);
    assert.ok(
      !JSON.stringify(request0.messages).includes("distance"),
      "the distance is for the browser, not Claude",
    );
    assert.equal(
      events
        .filter((e) => e.type === "text")
        .map((e) => e.text)
        .join(""),
      ANSWER,
    );
    assert.deepEqual(events.at(-1), { type: "done" });
    assert.ok(!events.some((e) => e.type === "error"));

    const request = upstream.claudeRequests.at(-1);
    assert.equal(request.model, "claude-opus-5-6");
    assert.equal(request.stream, true);
    assert.equal(request.output_config.effort, "medium");
    assert.equal(request.thinking, undefined);
    assert.deepEqual(
      request.tools.map((t) => t.name),
      ["search_notes"],
    );
    assert.match(
      request.messages.at(-1).content,
      /<notes>[\s\S]*replicas converge[\s\S]*<\/notes>/,
    );
    assert.match(
      request.system,
      /Name: Tester/,
      "the profile personalizes the prompt",
    );
    assert.match(
      request.system,
      /How their notes are organized: folders by topic; notes link to each other/,
    );
    assert.match(request.system, /More about their notes: PARA/);
  });

  test("Claude can search again before answering", async () => {
    const before = upstream.claudeRequests.length;
    const { events } = await ask(app.url, [
      { role: "user", content: "SEARCH_MORE please" },
    ]);
    assert.ok(
      events.some((e) => e.type === "search" && e.query === "more detail"),
    );
    assert.equal(
      events
        .filter((e) => e.type === "text")
        .map((e) => e.text)
        .join(""),
      ANSWER_AFTER_SEARCH,
    );
    assert.equal(upstream.claudeRequests.length, before + 2);
    const second = upstream.claudeRequests.at(-1);
    assert.equal(second.messages.at(-2).role, "assistant");
    assert.equal(second.messages.at(-1).content[0].type, "tool_result");
    assert.equal(second.messages.at(-1).content[0].tool_use_id, "toolu_test_1");
  });

  test("thinker mode: more tools, more effort, and clarifying questions", async () => {
    const { events } = await ask(
      app.url,
      [{ role: "user", content: "ASK_ME something" }],
      "thinker",
    );
    assert.deepEqual(
      events.find((e) => e.type === "clarify"),
      { type: "clarify", question: "Which one?", options: ["A", "B"] },
    );
    assert.deepEqual(events.at(-1), { type: "done" });
    const request = upstream.claudeRequests.at(-1);
    assert.equal(request.output_config.effort, "high");
    assert.equal(request.thinking.type, "adaptive");
    assert.deepEqual(
      request.tools.map((t) => t.name),
      ["search_notes", "read_note", "ask_user"],
    );
  });

  test("a whole note read in thinker mode has no distance (listed last)", async () => {
    const { events } = await ask(
      app.url,
      [{ role: "user", content: "READ_NOTE b" }],
      "thinker",
    );
    const read = events
      .filter((e) => e.type === "sources")
      .flatMap((e) => e.sources)
      .find((s) => s.heading === "(whole note)");
    assert.equal(read.path, "b.md");
    assert.equal(read.distance, undefined);
  });

  test("ask_user is ignored in default mode", async () => {
    const { events } = await ask(app.url, [
      { role: "user", content: "ASK_ME please" },
    ]);
    assert.ok(!events.some((e) => e.type === "clarify"));
  });

  test("a Claude error becomes an error event, not a crash", async () => {
    const { status, events } = await ask(app.url, [
      { role: "user", content: "FAIL now" },
    ]);
    assert.equal(status, 200);
    assert.ok(events.some((e) => e.type === "error"));
    assert.deepEqual(events.at(-1), { type: "done" });
  });
});

describe("chat history", () => {
  const user = (content) => ({ role: "user", content });
  let id;

  test("an answer starts a saved chat, titled by its question", async () => {
    const { events } = await ask(app.url, [
      user("What is eventual consistency?"),
    ]);
    id = events[0].id;
    const { chats } = await (await api("/api/chats")).json();
    const listed = chats.find((c) => c.id === id);
    assert.equal(listed.title, "What is eventual consistency?");
    assert.equal(listed.turns, 1);
    assert.equal(chats[0].id, id, "newest first");

    const chat = await (await api(`/api/chats/${id}`)).json();
    const [turn] = chat.turns;
    assert.equal(turn.question, "What is eventual consistency?");
    assert.equal(turn.mode, "default");
    assert.equal(turn.answer, ANSWER);
    assert.equal(turn.sources[0].path, "uploads/consistency.md");
    assert.equal(turn.clarify, null);
    assert.equal(
      (await stat(join(app.dir, "data", "chats", `${id}.json`))).mode & 0o777,
      0o600,
    );
  });

  test("asking with the chat id continues the same chat", async () => {
    const { events } = await ask(
      app.url,
      [
        user("What is eventual consistency?"),
        { role: "assistant", content: ANSWER },
        user("SEARCH_MORE on that"),
      ],
      undefined,
      id,
    );
    assert.equal(events[0].id, id);
    const chat = await (await api(`/api/chats/${id}`)).json();
    assert.equal(chat.turns.length, 2);
    assert.equal(
      chat.title,
      "What is eventual consistency?",
      "the title stays",
    );
    assert.deepEqual(chat.turns[1].steps, [
      { type: "search", query: "more detail" },
    ]);
    assert.equal(chat.turns[1].answer, ANSWER_AFTER_SEARCH);
  });

  test("a clarifying question is saved with its options", async () => {
    const { events } = await ask(app.url, [user("ASK_ME about it")], "thinker");
    const chat = await (await api(`/api/chats/${events[0].id}`)).json();
    assert.deepEqual(chat.turns[0].clarify, {
      question: "Which one?",
      options: ["A", "B"],
    });
    assert.equal(chat.turns[0].mode, "thinker");
  });

  test("a failed answer is not saved", async () => {
    const { events } = await ask(app.url, [user("FAIL here")]);
    assert.ok(events.some((e) => e.type === "error"));
    assert.equal((await api(`/api/chats/${events[0].id}`)).status, 404);
  });

  test("rename checks the title", async () => {
    const patch = (body) => api(`/api/chats/${id}`, json("PATCH", body));
    let res = await patch({ title: "  Consistency  " });
    assert.deepEqual(await res.json(), { id, title: "Consistency" });
    assert.equal(
      (await (await api(`/api/chats/${id}`)).json()).title,
      "Consistency",
    );
    for (const title of ["", "   ", "x".repeat(121), 42])
      assert.equal((await patch({ title })).status, 400, String(title));
  });

  test("only well-formed chat ids are accepted", async () => {
    for (const bad of ["abc", "..%2Fprofile", "..%2F..%2Fserver.mjs"])
      assert.equal((await api(`/api/chats/${bad}`)).status, 400, bad);
    assert.equal(
      (await ask(app.url, [user("hi")], undefined, "../../profile")).status,
      400,
    );
    const unknown = "00000000-0000-4000-8000-000000000000";
    assert.equal((await api(`/api/chats/${unknown}`)).status, 404);
    assert.equal(
      (await api(`/api/chats/${unknown}`, { method: "DELETE" })).status,
      404,
    );
  });

  test("answers finishing together in one chat both keep their turn", async () => {
    const first = await ask(app.url, [user("First at once")]);
    const chatId = first.events[0].id;
    const history = (q) => [
      user("First at once"),
      { role: "assistant", content: ANSWER },
      user(q),
    ];
    await Promise.all([
      ask(app.url, history("Second at once"), undefined, chatId),
      ask(app.url, history("Third at once"), undefined, chatId),
    ]);
    const chat = await (await api(`/api/chats/${chatId}`)).json();
    assert.deepEqual(chat.turns.map((t) => t.question).sort(), [
      "First at once",
      "Second at once",
      "Third at once",
    ]);
    const files = await readdir(join(app.dir, "data", "chats"));
    assert.ok(!files.some((f) => f.endsWith(".tmp")), "no temp files left");
  });

  test("delete removes the chat and its file", async () => {
    const res = await api(`/api/chats/${id}`, { method: "DELETE" });
    assert.deepEqual(await res.json(), { id, deleted: true });
    assert.equal((await api(`/api/chats/${id}`)).status, 404);
    const { chats } = await (await api("/api/chats")).json();
    assert.ok(!chats.some((c) => c.id === id));
    const files = await readdir(join(app.dir, "data", "chats"));
    assert.ok(!files.includes(`${id}.json`));
  });
});

describe("usage", () => {
  test("counts Claude and embedding tokens per day", async () => {
    const res = await api("/api/usage?days=7");
    assert.equal(res.status, 200);
    const report = await res.json();
    assert.equal(report.range, 7);
    assert.equal(report.days.length, 7);
    assert.equal(
      report.days.at(-1).date,
      new Date().toISOString().slice(0, 10),
    );

    const today = report.days.at(-1);
    // the fake Claude reports 10 input and 5 output tokens per request
    assert.ok(today.claude.requests >= 5);
    assert.equal(today.claude.input, today.claude.requests * 10);
    assert.equal(today.claude.output, today.claude.requests * 5);
    const expected = (today.claude.input * 4 + today.claude.output * 20) / 1e6;
    assert.ok(Math.abs(today.claude.cost - expected) < 1e-12);
    assert.ok(today.embedding.requests > 0 && today.embedding.tokens > 0);

    assert.equal(
      report.models.claude["claude-opus-5-6"].requests,
      today.claude.requests,
    );
    assert.ok(report.models.embedding["test/embedding"].tokens > 0);
    assert.equal(report.unpriced, false);
    assert.ok(
      !JSON.stringify(report).includes("consistency"),
      "no content, only counts",
    );
  });

  test("unknown ranges fall back to 30 days", async () => {
    for (const q of ["", "?days=5", "?days=abc"])
      assert.equal(
        (await (await api(`/api/usage${q}`)).json()).days.length,
        30,
        q,
      );
  });

  test("a stop or restart writes pending counts to disk", async () => {
    // A separate app: stopping the shared one would end the other tests.
    const other = await startApp(upstream.url);
    try {
      await ask(other.url, [{ role: "user", content: "Count me" }]);
      await other.stop({ keep: true }); // SIGTERM, before the 2 s save timer
      const saved = JSON.parse(
        await readFile(join(other.dir, "data", "usage.json"), "utf8"),
      );
      const today = new Date().toISOString().slice(0, 10);
      assert.equal(saved.days[today].claude["claude-opus-5-6"].requests, 1);
    } finally {
      await other.stop(); // already stopped: just removes the temp dir
    }
  });

  test("serves the usage page", async () => {
    const res = await api("/usage");
    assert.equal(res.status, 200);
    assert.match(await res.text(), /usage · knowledge\.engine/);
  });
});

test("health reports where it runs and recent timings, without secrets", async () => {
  // Make the newest answer a failed one here, so the test doesn't depend on which test ran last.
  await ask(app.url, [{ role: "user", content: "FAIL for health" }]);
  const res = await api("/api/health");
  assert.equal(res.status, 200);
  const text = await res.text();
  for (const secret of [
    "test-anthropic-key",
    "test-embedding-key",
    upstream.url,
  ])
    assert.ok(!text.includes(secret), `health leaks ${secret}`);

  const health = JSON.parse(text);
  assert.equal(health.onSprite, false);
  assert.equal(health.claude.model, "claude-opus-5-6");
  assert.equal(health.embedding.model, "test/embedding");
  assert.equal(health.embedding.ownKey, false);
  assert.ok(health.index.chunks >= 1);
  assert.ok(health.answers.count >= 4);
  assert.ok(health.answers.failed >= 1);
  assert.deepEqual(
    { ok: health.answers.last.ok, error: health.answers.last.error },
    { ok: false, error: "HTTP 400" },
  );
  assert.equal(typeof health.answers.medianMs, "number");
});
