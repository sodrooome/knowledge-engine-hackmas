// Minimal structured logger, no dependencies.
//   LOG_LEVEL=debug|info|warn|error   (default: info)
//   NODE_ENV=production -> one JSON object per line (for `sprite-env service logs`, grep, jq)
//   otherwise           -> readable single lines, error stacks underneath
// Never pass secrets, note contents, or question text as fields.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel = LEVELS[process.env.LOG_LEVEL?.toLowerCase()] ?? LEVELS.info;
const asJson = process.env.NODE_ENV === "production";

/** Errors don't JSON.stringify; keep the useful parts (incl. Anthropic SDK status/requestID). */
function serializeError(err) {
  if (!(err instanceof Error)) return { message: String(err) };
  const out = { name: err.name, message: err.message };
  if (err.status !== undefined) out.status = err.status;
  if (err.requestID) out.requestID = err.requestID;
  if (err.cause) out.cause = serializeError(err.cause);
  out.stack = err.stack;
  return out;
}

function format(value) {
  if (typeof value === "string")
    return /[\s="]/.test(value) ? JSON.stringify(value) : value;
  return JSON.stringify(value);
}

function write(level, msg, fields) {
  if (LEVELS[level] < minLevel) return;
  const time = new Date().toISOString();
  const entry = { ...fields };
  if (entry.err !== undefined) entry.err = serializeError(entry.err);
  const stream = LEVELS[level] >= LEVELS.warn ? process.stderr : process.stdout;

  if (asJson) {
    stream.write(JSON.stringify({ time, level, msg, ...entry }) + "\n");
    return;
  }
  const { err, ...rest } = entry;
  const kv = Object.entries(rest)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${format(v)}`)
    .join(" ");
  const head = `${time.slice(11, 23)} ${level.toUpperCase().padEnd(5)} ${msg}`;
  const errLine = err
    ? `\n${err.stack ?? `${err.name ?? "Error"}: ${err.message}`}`
    : "";
  stream.write(`${head}${kv ? ` ${kv}` : ""}${errLine}\n`);
}

function createLogger(bindings = {}) {
  const at = (level) => (msg, fields) =>
    write(level, msg, { ...bindings, ...fields });
  return {
    debug: at("debug"),
    info: at("info"),
    warn: at("warn"),
    error: at("error"),
    /** Logger whose lines all carry `fields`, e.g. a request id. */
    child: (fields) => createLogger({ ...bindings, ...fields }),
  };
}

export const log = createLogger();
