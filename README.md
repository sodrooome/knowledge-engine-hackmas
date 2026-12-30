# knowledge-engine-hackmas

[![Built for Fly.io Hack-mas 2026](https://img.shields.io/badge/Built%20for-Fly.io%20Hack--mas%202026-5046e4?logo=flydotio&logoColor=white)](https://fly.io/hackmas/) [![Runs on a Fly.io Sprite](https://img.shields.io/badge/Runs%20on-Sprites-996bec?logo=flydotio&logoColor=white)](https://fly.io/sprites/)

A personal agent for your Obsidian vault: ask a question, and Claude answers from your own notes with citations you can click. It runs on a [Fly.io Sprite](https://fly.io/sprites/), and every Claude call goes through a Sprites connector. Built for [Hack-mas 2026](https://fly.io/hackmas/).

## Features

- **Agent search:** the app searches once, then Claude may run up to 4 follow-up searches before answering.
- **Thinker mode:** switch it on in the composer for harder questions. Claude thinks longer (shown in a collapsible block), takes up to 10 steps, reads whole notes and follows `[[links]]` (`read_note`), and may ask you a clarifying question with clickable answers (`ask_user`). Slower, and uses more tokens.
- **Citations:** answers cite `[n]` sources. Click one to see the passage, file, heading, and lines.
- **Link graph (experimental):** an Obsidian-style graph of each cited note (`[[links]]`, backlinks, `#tags`).
- **Notes:** upload (via **+**, or drag in) `.md` files, then view or delete them. They're searchable right away.
- **Profile** (`/profile`): name, photo, about you, and how you organize your vault, which the agent uses to personalize answers. It can also store your own embedding key (BYOK). The key is checked before it's saved and never sent back to the browser.
- **Onboarding** when the index is empty, a stop button, Markdown answers, and dark mode.
- **Terminal agent:** Claude Code on the Sprite gets the same search as an MCP tool (`make agent`).

**Reused:** [`knowledge-engine`](https://github.com/sodrooome/knowledge-engine), my library from npm (parsing, chunking, embeddings, LanceDB, MCP tool). **Built during Hack-mas:** everything in this repo.

## Architecture

```mermaid
flowchart TB
  user(["You, in the browser"])

  subgraph sprite["Fly.io Sprite"]
    chat["server.mjs<br/>chat service"]
    ke["knowledge-engine<br/>parse · chunk · embed"]
    db[("LanceDB<br/>vector index")]
    vault[/"Obsidian vault<br/>.md notes"/]
    cc["Claude Code<br/>search_vault (MCP)"]
  end

  gw{{"Sprites connector<br/>Anthropic gateway"}}
  claude["Claude Opus 5.6<br/>agent loop"]
  emb["Embedding API<br/>OpenRouter or your key"]

  user -- "question → streamed answer + citations" --> chat
  vault -- "index / upload" --> ke
  ke -- "vectors" --> db
  ke <--> emb
  chat -- "messages + tools" --> gw
  gw --> claude
  claude -. "search_notes · read_note · ask_user" .-> chat
  chat -- "semantic search" --> db
  chat -- "read whole note" --> vault
  cc --> db
```

## Run it on a Sprite

Requires Node.js 20+ and an [OpenRouter](https://openrouter.ai/) key for embeddings (Anthropic has no embeddings API).

1. **Connector:** in Fly.io, go to **Sprites -&gt; Connectors -&gt; Add connector -&gt; Anthropic**. Set the access policy to name prefix `prod-flyio-hackmas` and label `env:production`. The Sprite must match both.
2. **Install:**
   ```bash
   git clone https://github.com/sodrooome/knowledge-engine-hackmas.git && cd knowledge-engine-hackmas
   make install
   cp .env.example .env    # connector base URL + OpenRouter key
   ```
3. **Index your vault** (at `./vault`): `make index`
4. **Start the service:** `make service-register`, then open `https://chat--<sprite>--default--<org>.sprites.app/`.

> Keep that URL private (the default). The app has no login of its own.

After pulling new code: `make install && make service-restart`.

## Run locally

The connector only works inside the Sprite, so locally use your own Claude credentials:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
grep -v '^ANTHROPIC_' .env | sed 's/^NODE_ENV=.*/NODE_ENV=development/' > .env.local
make demo        # indexes demo-vault/ and serves http://localhost:3000
```

`make` uses `.env.local` when it exists, otherwise `.env`. `demo-vault/` holds 12 linked sample notes (distributed systems, testing, economics, this project).

## Configuration

See `.env.example`.

| Variable                                  | What it does                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY` | Sprite only: the connector URL and the placeholder key `sprites`         |
| `EMBEDDING_API_KEY`                       | OpenRouter key (required)                                                |
| `EMBEDDING_BASE_URL`, `EMBEDDING_MODEL`   | Default: OpenRouter, `google/gemini-embedding-001`                       |
| `LANCEDB_PATH`                            | Index location, e.g. `./data/lancedb`                                    |
| `VAULT_PATH`                              | Vault folder (default `./vault`). Uploads go to `$VAULT_PATH/uploads/`   |
| `PROFILE_PATH`                            | Profile file (default `./data/profile.json`, readable only by its owner) |
| `NODE_ENV`, `LOG_LEVEL`                   | `production` logs JSON lines. Levels: `debug`, `info`, `warn`, `error`   |

Run `make` to list all targets (`index`, `query`, `serve`, `demo`, `agent`, `check`, `format`, `service-*`). Logs never include question text, note contents, or keys.

## API

| Method & path                    | Purpose                                                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/ask`                  | Ask. Body `{ history, mode }`. Streams NDJSON: `sources`, `search`, `read`, `thinking`, `clarify`, `text`, `error`, `done` |
| `GET`/`POST /api/notes`          | List uploaded notes, or upload `{ name, content }`                                                                         |
| `GET`/`DELETE /api/notes/<name>` | Read a note, or delete it and its index entries                                                                            |
| `GET /api/graph?path=&depth=`    | Link graph of a vault note (depth 1 or 2)                                                                                  |
| `GET /api/suggestions`           | Example questions from recent note titles                                                                                  |
| `GET`/`PUT /api/profile`         | Read or save the profile (the key comes back only as `…abcd`)                                                              |
| `GET /api/status`                | Number of indexed chunks                                                                                                   |

## Known limits

- No built-in login: keep the Sprite URL private.
- Embeddings still use a key on the machine: `.env`, or your own key in `data/profile.json` (not encrypted).
- Changing the embedding model starts a new, empty index. Re-upload or re-index your notes.
- Running `make index` after editing a note keeps the old version's entries (a `knowledge-engine` bug). Uploads aren't affected.
