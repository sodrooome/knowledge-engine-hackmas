# Changelog

All notable changes to this project are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.1] - 2026-12-30

### Fixed

- **Tables in answers:** Markdown tables (often used by Thinker mode) were shown as raw `|` pipes. They now render as real tables, with column alignment and with formatting and citations inside cells.

### Added

- **Landing page:**
  - Fly.io palette and "built for Fly.io" logo chips
  - an architecture diagram (Mermaid)
  - a demo GIF recorded on the demo vault
- **README:** the architecture diagram and "Built for Fly.io Hack-mas" and "Runs on Sprites" badges.

## [0.1.0] - 2026-12-30

First release, built for [Fly.io Hack-mas 2026](https://fly.io/hackmas/): a personal agent for your Obsidian vault, running on a Fly.io Sprite. Built on [`knowledge-engine`](https://github.com/sodrooome/knowledge-engine) (from npm).

### Added

- **Web chat** on the Sprite (`server.mjs` + `public/`), with answers streamed as NDJSON.
- **Agent search:** one search up front, then up to 4 follow-up `search_notes` calls that Claude makes on its own.
- **Thinker mode:**
  - higher effort and up to 10 steps
  - `read_note`, which reads whole notes and follows `[[links]]`
  - `ask_user`, which asks a clarifying question with clickable answers
  - a collapsible block with reasoning summaries
- **Unified composer:** the question box, a "+" button that opens your notes, the Default/Thinker switch, and send/stop, all in one box.
- **Citations:**
  - `[n]` links that open the exact passage, with file, heading, and line range
  - a hover card with an excerpt
  - a "Sources" grid that fades sources the answer didn't cite
- **Markdown answers**, rendered safely without `innerHTML`.
- **Notes:**
  - upload `.md` files (button, "+", or drag and drop) and index them right away
  - list, view, and delete notes, with a confirmation dialog and toasts
  - re-uploading a note replaces its old index entries
- **Link graph (experimental):** an Obsidian-style local graph of each cited note (wikilinks, backlinks, `#tags`, links to notes that don't exist yet). It opens fullscreen, has a 2-hop view, and re-centers when you click a note.
- **Onboarding:** three steps shown while the index is empty.
- **Example questions** taken from your most recently edited notes.
- **Profile page** (`/profile`):
  - name (required), photo (up to 2 MB, cropped to a square), about you, and how you manage your vault; the agent uses these to personalize answers
  - bring your own embedding key, with a "Test connection" button
  - the key is checked before saving and never sent back to the browser
- **Running on a Sprite:**
  - Claude calls go through the Sprites Anthropic connector
  - the app runs as a supervised `chat` service (`make service-*`)
  - Claude Code in the terminal gets the `search_vault` MCP tool
- **Design:** Big Shoulders, Literata, and IBM Plex Mono with red brush accents, plus a light/dark theme toggle.
- **Structured logger:** JSON lines in production and readable lines in development. Logs never include questions, note contents, or keys.
- **Demo vault** (`demo-vault/`): 12 linked notes, and `make demo`.
- **Landing page** for GitHub Pages (`docs/`).
- **Makefile** for install, index, query, serve, demo, agent, check, format, and service commands. **Prettier** for formatting.

### Known limits

- No built-in login: keep the Sprite URL private.
- Embedding keys live on the machine (`.env`, or `data/profile.json` without encryption).
- Changing the embedding model starts a new, empty index.
- Running `make index` after editing a note keeps the old version's index entries (a `knowledge-engine` bug). Uploads aren't affected.

[0.1.1]: https://github.com/sodrooome/knowledge-engine-hackmas/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/sodrooome/knowledge-engine-hackmas/releases/tag/v0.1.0
