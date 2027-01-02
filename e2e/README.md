# End-to-end tests

Browser tests for the web chat's essential desktop flows, written in TypeScript with [Playwright](https://playwright.dev).

They're offline. Playwright starts the real `server.mjs` (on port 4173) only to serve the pages. Every `/api/*` call is answered in the browser by `tests/mocks.ts`, so nothing reaches Claude, the embedding API, or a vault.

## What's covered

| Spec                   | Flows                                                                                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/chat.spec.ts`   | intro and "try asking" questions, onboarding on an empty vault, asking a question (streamed answer, citation, sources, chat URL), opening a passage, Thinker mode |
| `tests/layout.spec.ts` | chat sidebar and its remembered toggle, theme cycle, the app's tooltip, profile and usage pages                                                                   |

Desktop only (Chromium, 1440×900).

## Run

From the repo root:

```sh
make e2e-install   # once: dependencies and the Chromium browser
make e2e           # run the tests
```

Or from this folder:

```sh
npm ci
npx playwright install chromium
npm test              # headless
npm run test:ui       # Playwright's UI mode
npm run typecheck     # tsc --noEmit
```

A failed test keeps its trace in `test-results/`. Open it with `npx playwright show-trace <path>/trace.zip`.

## Adding a test

Call `mockApi(page, { notes, suggestions, chats })` before `page.goto`. It returns `asked`, the `/api/ask` request bodies the page sent. An API path it doesn't know returns a 404, so add a case to `tests/mocks.ts` when a page needs a new endpoint.
