// Browser-side fakes for the server's /api/*: nothing the app asks for leaves the test.
import type { Page, Route } from "@playwright/test";

export const SOURCE = {
  n: 1,
  path: "distributed-systems/Eventual consistency.md",
  heading: "Eventual consistency",
  startLine: 3,
  endLine: 9,
  distance: 0.12,
  text: "Replicas **converge** once writes stop.",
};

export const ANSWER = "Replicas converge once writes stop [1].";

export const CHAT = {
  id: "chat-1",
  title: "What is eventual consistency?",
  updated: new Date().toISOString(),
};

type Options = {
  notes?: number;
  suggestions?: string[];
  chats?: (typeof CHAT)[];
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

/** Mock every /api/* call; returns the /api/ask request bodies the page sent. */
export async function mockApi(page: Page, opts: Options = {}) {
  const {
    notes = 12,
    suggestions = ["What did I write about idempotency?"],
    chats = [],
  } = opts;
  const asked: unknown[] = [];

  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    switch (pathname) {
      case "/api/status":
        return json(route, { notes });
      case "/api/health":
        return json(route, {
          ok: true,
          onSprite: false,
          host: "test",
          checks: [],
        });
      case "/api/suggestions":
        return json(route, { questions: notes ? suggestions : [] });
      case "/api/chats":
        return json(route, { chats });
      case "/api/profile":
        return json(route, { name: "Test User", about: "" });
      case "/api/notes":
        return json(route, { notes: [] });
      case "/api/graph":
        return json(route, { center: SOURCE.path, nodes: [], links: [] });
      case "/api/ask": {
        asked.push(route.request().postDataJSON());
        // The server streams NDJSON: one event per line.
        const events = [
          { type: "chat", id: CHAT.id },
          { type: "sources", sources: [SOURCE] },
          { type: "text", text: ANSWER },
          { type: "done" },
        ];
        return route.fulfill({
          contentType: "application/x-ndjson",
          body: events.map((e) => JSON.stringify(e)).join("\n") + "\n",
        });
      }
      default:
        return json(route, { error: `unmocked ${pathname}` }, 404);
    }
  });
  return { asked };
}
