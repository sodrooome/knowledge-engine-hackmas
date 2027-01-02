# Changelog

All notable changes to this project are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.3] - 2027-01-02

### Fixed

- **Graph node tooltips:** hovering a node in the link graph showed the browser's plain tooltip. It now uses the app's own tooltip.
- **Tooltips in dialogs:** the app's tooltip showed behind modal dialogs such as the fullscreen graph. It now shows inside the open dialog.
- **Phone layout:**
  - the chat area was only 70% of the screen height, so the composer floated mid-screen and the "try asking" questions were pushed out of view. It now fills the screen, with the composer at the bottom.
  - the chat, profile and usage links in the header overlapped the wordmark on the profile and usage pages. They're hidden on phones. Profile and Usage are in the sidebar's account menu, and the wordmark goes back to chat.
  - the profile photo's "?" help was cut off at the screen's right edge. It now opens to the left of the "?".

### Added

- **End-to-end tests** (`e2e/`, TypeScript and Playwright): the essential desktop flows, from the intro and onboarding to asking, citations, the sidebar, the theme and tooltips. Offline: the API is mocked in the browser. Run them with `make e2e` (first time: `make e2e-install`).

## [0.2.2] - 2027-01-01

### Fixed

- **Chats could lose a turn:** two answers finishing at the same time in one chat (say, in two tabs), or a rename during an answer, could overwrite each other's change. Changes to one chat now happen one at a time.
- **Cut-off files after a crash:** chats, the profile (which can hold your embedding key), and usage counts are written to a temporary file and then renamed, so a crash mid-write can't leave a broken file.
- **Cancel looked selected in dialogs:** a confirm dialog focuses Cancel when it opens, and focus used the hover fill, so Cancel showed pink with dark text. Buttons now fill only on hover or keyboard focus, and the dialog's Cancel fills white instead of pink, so it never competes with the red Delete.
- **Usage lost on restart:** stopping or restarting the server (for example, a Sprite service restart) now writes the counts from the last 2 seconds instead of dropping them.

### Changed

- **README:** the intro matches the landing page's pitch.
- **Landing page:** a new demo GIF showing the current app.

### Added

- `LICENSE` (MIT) and `CONTRIBUTING.md` with setup, conventions, and checks.

## [0.2.1] - 2026-12-31

### Added

- **Landing page:**
  - an FAQ section
  - a footer with GitHub and Claude icons

### Changed

- **Sources sorted by information proximity:** the Sources list now puts the closest matches first, with a grey "Sorted by information proximity" note beside the title. Before, Thinker mode's follow-up searches and whole-note reads were added to the end, so the closest match could land last. The `[n]` numbers stay as cited. Whole notes read by Claude go after the search matches. Chats saved before this keep their original order.
- **Formatted passages:** the passage panel shows a source or uploaded note as formatted Markdown (headings, lists, code, tables) instead of raw text.
- **Smoother sidebar:** hiding or showing the chat sidebar slides it in or out while the chat widens, instead of jumping. The phone drawer's dim background fades. Reduced-motion settings turn the animation off.
- **README:** a hand-drawn architecture diagram (`docs/architecture.png`) replaces the Mermaid chart, and a CI badge.
- **Landing page repositioned:** the hero, "Why this one" cards, and two new FAQ answers pitch it as a second brain that lives on your Sprite, for people who want answers checkable to the line. One FAQ answer compares it honestly with Claude Projects, NotebookLM, and Obsidian plugins.
- **Landing page:** the preview drawing shows the sorted Sources and a formatted passage. The features and FAQ text mention source order, chat history, and usage counts.

### Fixed

- **First run with an empty vault:** the onboarding steps now show whenever the vault has no notes, even if an older index is still on disk (for example after `make demo`). With notes, the "try asking" questions show instead, built from your newest notes. The fixed sample questions are gone. `GET /api/status` now also returns `notes`, the number of notes in the vault.
- **Landing page:** the hero had no side padding on phones.

## [0.2.0] - 2026-12-31

### Added

- **Chat history:** chats are saved on the server (`data/chats/`, one file per chat, readable only by its owner) and survive reloads and restarts.
  - A left sidebar lists them by day (today, yesterday, previous 7 days, older), with rename and delete. On narrow screens it's a drawer.
  - Each chat has its own address (`/?chat=<id>`), so a reload reopens it.
  - The command palette can start a new chat, show or hide the sidebar, and search chats by title.
  - New endpoints: `GET /api/chats` and `GET`/`PATCH`/`DELETE /api/chats/<id>`. `/api/ask` takes an optional `chatId` and first sends a `chat` event with the chat's id.
- **Usage page** (`/usage`, a new tab next to "chat" on the profile page):
  - Claude tokens per day (input and output, stacked) and estimated embedding tokens per day, for 7, 30 or 90 days, with hover tooltips and a table view
  - totals, an estimated Claude cost from list prices, and a per-model table
  - counted by the server into `data/usage.json` (counts only); `GET /api/usage`

### Changed

- **Simpler header:** the "notes" button is gone (the composer's **+** opens your notes), and festive mode is now the third state of the theme button: light → dark → festive.
- **Sources appear when the answer is done:** the Sources list stays hidden while an answer streams, then fades in at the end (also after Stop or an error). `[n]` citations work during streaming.
- **Passage panel appears on demand:** the right-hand panel is hidden until you open a citation, source, or note, and the chat uses the full width until then.
- **Friendlier "how your notes are organized":** the profile's free-text vault field is now a set of plain-language choices (folders by topic, dated notes, links, tags, …) with examples, plus an optional "anything else" box. No Obsidian knowledge needed. Saved as `vaultHabits` in the profile.
- **Account menu in the sidebar:** your avatar and name moved from the header to the bottom of the chat sidebar, like ChatGPT or Claude. It opens a small menu with Profile and Usage.
- **Sidebar on every page:** the profile and usage pages show the chat sidebar too, so your chats and a way back are always one click away.
- **Tooltips in the app's style:** every tooltip (header, composer, sources, sidebar) uses the page's card style instead of the browser's.
- Only the last 14 turns of a long chat are sent to Claude with each question.

## [0.1.2] - 2026-12-31

### Added

- **Status pill** in the header: shows whether the app runs on a Fly.io Sprite or locally. It opens a panel with the models, index size, uptime, and recent answer times. Backed by a new `GET /api/health`, which keeps timings only, never questions, keys, or the connector URL.
- **Command palette** (`Ctrl/⌘ + K`): switch mode, upload, open notes or the graph, show the status, toggle the theme or festive mode, edit the profile, or type a question and ask it.
- **Live graph:** the fullscreen graph settles with animation, and nodes can be dragged. A click without dragging still re-centers it.
- **Festive mode:** snow, a Hack-mas sticker, and a twinkling ✱ brand dot. Off by default, and no snow for people who prefer reduced motion.
- **Tests:** unit tests (Markdown tables, the logger) and integration tests that run the real server against fake embedding and Claude services, so they need no keys or network. Run them with `make test`.
- **CI:** GitHub Actions runs the lint check and the tests on pushes and pull requests.

### Changed

- Thin scrollbars in the theme's colors.
- README: grammar fixes and the new features.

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

[Unreleased]: https://github.com/sodrooome/knowledge-engine-hackmas/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/sodrooome/knowledge-engine-hackmas/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/sodrooome/knowledge-engine-hackmas/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/sodrooome/knowledge-engine-hackmas/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/sodrooome/knowledge-engine-hackmas/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/sodrooome/knowledge-engine-hackmas/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/sodrooome/knowledge-engine-hackmas/releases/tag/v0.1.0
