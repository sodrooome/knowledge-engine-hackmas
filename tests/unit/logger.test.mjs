// The logger reads LOG_LEVEL and NODE_ENV at import, so each case runs in its own process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LOGGER = fileURLToPath(new URL("../../logger.mjs", import.meta.url));

function run(code, env) {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { log } from ${JSON.stringify(LOGGER)};\n${code}`,
    ],
    { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return result;
}

const jsonLines = (text) =>
  text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

test("production writes one JSON object per line", () => {
  const { stdout } = run(`log.info("hello", { ms: 12, path: "/x" });`, {
    NODE_ENV: "production",
  });
  const [entry] = jsonLines(stdout);
  assert.equal(entry.level, "info");
  assert.equal(entry.msg, "hello");
  assert.equal(entry.ms, 12);
  assert.equal(entry.path, "/x");
  assert.match(entry.time, /^\d{4}-\d\d-\d\dT/);
});

test("warn and error go to stderr, the rest to stdout", () => {
  const { stdout, stderr } = run(
    `log.info("a"); log.warn("b"); log.error("c");`,
    {
      NODE_ENV: "production",
    },
  );
  assert.deepEqual(
    jsonLines(stdout).map((e) => e.msg),
    ["a"],
  );
  assert.deepEqual(
    jsonLines(stderr).map((e) => e.msg),
    ["b", "c"],
  );
});

test("LOG_LEVEL drops lines below it", () => {
  const { stdout, stderr } = run(
    `log.debug("d"); log.info("i"); log.warn("w");`,
    {
      NODE_ENV: "production",
      LOG_LEVEL: "warn",
    },
  );
  assert.equal(stdout, "");
  assert.deepEqual(
    jsonLines(stderr).map((e) => e.msg),
    ["w"],
  );
});

test("errors are serialized with name, message, status and cause", () => {
  const { stderr } = run(
    `const err = new Error("boom", { cause: new TypeError("inner") });
     err.status = 401;
     log.error("failed", { err });`,
    { NODE_ENV: "production" },
  );
  const [{ err }] = jsonLines(stderr);
  assert.equal(err.name, "Error");
  assert.equal(err.message, "boom");
  assert.equal(err.status, 401);
  assert.equal(err.cause.name, "TypeError");
  assert.equal(err.cause.message, "inner");
  assert.ok(err.stack);
});

test("child loggers carry their fields on every line", () => {
  const { stdout } = run(
    `log.child({ reqId: "ab12" }).info("request", { status: 200 });`,
    {
      NODE_ENV: "production",
    },
  );
  const [entry] = jsonLines(stdout);
  assert.equal(entry.reqId, "ab12");
  assert.equal(entry.status, 200);
});

test("development writes readable key=value lines", () => {
  const { stdout } = run(
    `log.info("listening", { port: 3000, note: "two words" });`,
    {
      NODE_ENV: "development",
    },
  );
  assert.match(stdout, /INFO {2}listening port=3000 note="two words"\n$/);
});
