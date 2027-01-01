# knowledge-engine-hackmas

[![Built for Fly.io Hack-mas 2026](https://img.shields.io/badge/Built%20for-Fly.io%20Hack--mas%202026-5046e4?logo=flydotio&logoColor=white)](https://fly.io/hackmas/) [![Runs on a Fly.io Sprite](https://img.shields.io/badge/Runs%20on-Sprites-996bec?logo=flydotio&logoColor=white)](https://fly.io/sprites/) [![CI](https://github.com/sodrooome/knowledge-engine-hackmas/actions/workflows/ci.yml/badge.svg)](https://github.com/sodrooome/knowledge-engine-hackmas/actions/workflows/ci.yml)

A second brain that lives on your own [Fly.io Sprite](https://fly.io/sprites/). It's for people who keep a real Markdown vault and want answers they can check, down to the line: Claude searches your notes like a researcher and cites the exact passages. The app is always on, and every Claude call goes through the Sprites connector, so no Anthropic key lives on the machine. Built for [Hack-mas 2026](https://fly.io/hackmas/).

## Features

- **Agent search:** the app searches once, then Claude may run up to 4 follow-up searches before answering.
- **Thinker mode:** switch it on in the composer for harder questions. Claude thinks longer (shown in a collapsible block), takes up to 10 steps, reads whole notes, follows the links between them, and may ask you a clarifying question with clickable answers. Slower, and uses more tokens.
- **Citations:** answers cite your own notes as sources, listed closest match first. Click one to see the passage, formatted like the note, with its file, heading, and lines.
- **Link graph (experimental):** an Obsidian-style graph of each cited note, with links, backlinks, and tags.
- **Notes:** upload (via **+** or drag in) `.md` files, then view or delete them. They're searchable right away.
- **Profile:** name, photo, about you, and how you organize your vault, which the agent uses to personalize answers. It can also store your own embedding key (BYOK). The key is checked before it's saved and never sent back to the browser.
- **Status pill:** shows whether the app is on a Sprite, with a panel for models, index size, uptime, and recent answer times (timings only).
- **Chat history:** chats are saved on the server and listed in a left sidebar by day. Reopen, rename, or delete them, and a reload keeps your place. The sidebar slides away when you don't need it.
- **Usage** (from the account menu at the bottom of the sidebar): Claude and embedding tokens per day as charts, with totals, an estimated Claude cost, and a per-model table. Counts only, never content.
- **Command palette** (`Ctrl/⌘ + K`): switch mode, upload, open notes or the graph, toggle theme, or type a question and ask it.
- **Live graph:** the fullscreen graph settles with animation, and you can drag nodes.
- **Themes:** the header button cycles light, dark, and festive (dark with snow and a Hack-mas sticker).
- **Onboarding:** first-run steps while the vault has no notes; once it has some, "try asking" suggests questions from your newest notes.
- **Also:** a Stop button and Markdown answers (tables, code, lists).
- **Terminal agent:** Claude Code on the Sprite gets the same search as an MCP tool.

**Built on:** [`knowledge-engine`](https://github.com/sodrooome/knowledge-engine), my own CLI personal agent, which provides the parsing, chunking, embeddings, LanceDB storage, and MCP tool. It has no interface of its own, so this project adds one, along with a more complete set of features.

## Architecture

![Architecture: in your browser, you talk to the chat service on a Fly.io Sprite. The chat service reads whole notes from your Obsidian vault (1), and the vault is indexed or uploaded into the knowledge-engine service (2), which gets vectors from an embedding API or your own key and stores them in LanceDB. The chat service runs semantic searches on LanceDB, and Claude Code on the Sprite searches it too through search_vault. Messages and tool calls go through the Sprite connectors (Anthropic and OpenRouter gateway) to the agent loop, which calls back with search note, read note, and ask user.](docs/architecture.png)

## Run it on a Sprite

Requires Node.js 20+ and an [OpenRouter](https://openrouter.ai/) key for embeddings (Anthropic has no embeddings API).

1. **Connector:** in Fly.io, go to Sprites -&gt; Connectors -&gt; Add connector -&gt; Anthropic. Set the access policy to name prefix `prod-flyio-hackmas` and label `env:production`. The Sprite must match both.
2. **Install:**
   ```bash
   git clone https://github.com/sodrooome/knowledge-engine-hackmas.git && cd knowledge-engine-hackmas
   make install
   cp .env.example .env # connector base URL + OpenRouter key
   ```
3. **Index your vault** (by default at `./vault`): `make index`
4. **Start the service:** run `make service-register`, then open `https://chat--<sprite>--default--<org>.sprites.app/`.

> Keep that URL private (the default), since the app has no login of its own yet.

After pulling new code, run `make install && make service-restart`.

## Run locally

The connector only works inside the Sprite, so locally use your own Claude credentials:

```bash
ant auth login   # or set ANTHROPIC_API_KEY
grep -v '^ANTHROPIC_' .env | sed 's/^NODE_ENV=.*/NODE_ENV=development/' > .env.local
make demo        # indexes demo-vault/ and serves http://localhost:3000
```

`make` uses `.env.local` when it exists, otherwise `.env`. `demo-vault/` holds 12 linked sample notes on topics I like to read about, such as distributed systems, testing, economics, and this project.

## Configuration

Set these before you run the app. `.env.example` lists them with comments, so copying it to `.env` (or `.env.local`) is the quickest start.

| Variable                                  | What it does                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY` | Sprite only: the connector URL and the placeholder key `sprites`              |
| `EMBEDDING_API_KEY`                       | OpenRouter key (required)                                                     |
| `EMBEDDING_BASE_URL`, `EMBEDDING_MODEL`   | Default: OpenRouter with `google/gemini-embedding-001`                        |
| `LANCEDB_PATH`                            | Index location, for example: `./data/lancedb`                                 |
| `VAULT_PATH`                              | Vault folder (default `./vault`). Uploads go to `$VAULT_PATH/uploads/`        |
| `PROFILE_PATH`                            | Profile file (default `./data/profile.json`, readable only by its owner)      |
| `USAGE_PATH`                              | Usage counts (default `usage.json` next to the profile)                       |
| `CHATS_PATH`                              | Chat history folder (default `chats/` next to the profile), one file per chat |
| `NODE_ENV`, `LOG_LEVEL`                   | `production` logs JSON lines. Levels: `debug`, `info`, `warn`, `error`        |

Run `make` to list all targets (`index`, `query`, `serve`, `demo`, `agent`, `check`, `format`, `service-*`). Logs never include question text, note contents, or keys.

## API

| Method & path                          | Purpose                                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/ask`                        | Ask. Body `{ history, mode, chatId? }`. Streams NDJSON: `chat`, `sources`, `search`, `read`, `thinking`, `clarify`, `text`, `error`, `done` |
| `GET`/`POST /api/notes`                | List uploaded notes, or upload `{ name, content }`                                                                                          |
| `GET`/`DELETE /api/notes/<name>`       | Read a note, or delete it and its index entries                                                                                             |
| `GET /api/graph?path=&depth=`          | Link graph of a vault note (depth 1 or 2)                                                                                                   |
| `GET /api/suggestions`                 | Example questions from recent note titles                                                                                                   |
| `GET`/`PUT /api/profile`               | Read or save the profile (the key comes back only as `…abcd`)                                                                               |
| `GET /api/chats`                       | Saved chats for the sidebar, newest first                                                                                                   |
| `GET`/`PATCH`/`DELETE /api/chats/<id>` | Open a chat, rename it (`{ title }`), or delete it                                                                                          |
| `GET /api/usage?days=7\|30\|90`        | Tokens per day for Claude and embeddings, per-model totals, cost estimate                                                                   |
| `GET /api/health`                      | Status pill: where it runs, models, index size, uptime, answer timings                                                                      |
| `GET /api/status`                      | Indexed chunks and notes in the vault (`{ chunks, notes }`); no notes shows the onboarding                                                  |

## Known limits

Known limitations, missing features, and open bugs:

- No built-in login: keep the Sprite URL private.
- Claude only: answers come from Claude Opus 5.6 through the Sprites connector, and the chat model or provider can't be changed yet. Only the embedding provider is configurable.
- Long chats keep only their last 14 turns as context, so Claude forgets earlier parts of a very long conversation. Start a new chat for a new topic.
- Usage counts are partial: embedding tokens are estimated (about 4 characters per token), and `make index` runs outside the server, so it isn't counted.
- Embeddings still use a key on the machine: `.env`, or your own key in `data/profile.json` (not encrypted).
- Changing the embedding model starts a new, empty index. Re-upload or re-index your notes.
- Running `make index` after editing a note keeps the old version's entries (a `knowledge-engine` bug). Uploads aren't affected.

## Contributing and license

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
