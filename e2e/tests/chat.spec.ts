import { expect, test } from "@playwright/test";
import { CHAT, SOURCE, mockApi } from "./mocks";

test.describe("home", () => {
  test("shows the intro and example questions from the notes", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "second brain",
    );
    const sticker = page.locator(".examples .sticker");
    await expect(sticker).toHaveText("What did I write about idempotency?");
    await expect(page.locator("#onboarding")).toBeHidden();
  });

  test("an example question fills the composer and enables Send", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");

    const send = page.getByRole("button", { name: "Send" });
    await expect(send).toBeDisabled();
    await page.locator(".examples .sticker").click();
    await expect(page.getByRole("textbox", { name: "Question" })).toHaveValue(
      "What did I write about idempotency?",
    );
    await expect(send).toBeEnabled();
  });

  test("an empty vault shows the getting-started steps instead", async ({
    page,
  }) => {
    await mockApi(page, { notes: 0 });
    await page.goto("/");

    await expect(
      page.getByRole("list", { name: "Getting started" }),
    ).toBeVisible();
    await expect(page.locator(".examples")).toBeHidden();
  });
});

test.describe("asking", () => {
  test("streams a cited answer with its sources", async ({ page }) => {
    const { asked } = await mockApi(page);
    await page.goto("/");

    await page
      .getByRole("textbox", { name: "Question" })
      .fill("What is eventual consistency?");
    await page.getByRole("textbox", { name: "Question" }).press("Enter");

    await expect(page.locator(".q")).toHaveText(
      "What is eventual consistency?",
    );
    await expect(page.locator(".intro")).toHaveCount(0);
    await expect(page.locator(".a .text")).toContainText(
      "Replicas converge once writes stop",
    );
    await expect(
      page.getByRole("button", { name: `Source 1: ${SOURCE.path}` }),
    ).toBeVisible();
    await expect(page.locator(".source")).toContainText(
      "Eventual consistency.md",
    );
    // a new chat keeps its address, so a reload reopens it
    await expect(page).toHaveURL(`/?chat=${CHAT.id}`);

    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      mode: "default",
      history: [{ role: "user", content: "What is eventual consistency?" }],
    });
  });

  test("a citation opens the passage panel", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Question" })
      .fill("What is eventual consistency?");
    await page.getByRole("button", { name: "Send" }).click();

    await page
      .getByRole("button", { name: `Source 1: ${SOURCE.path}` })
      .click();
    const passage = page.getByRole("complementary", { name: "Passage" });
    await expect(passage).toBeVisible();
    await expect(passage).toContainText(SOURCE.path);
    await expect(passage.locator("strong")).toHaveText("converge"); // rendered as Markdown
  });

  test("Thinker mode is sent with the question", async ({ page }) => {
    const { asked } = await mockApi(page);
    await page.goto("/");

    await page.getByText("Thinker", { exact: true }).click();
    await expect(page.locator("#mode-hint")).toContainText("Thinks longer");
    await page
      .getByRole("textbox", { name: "Question" })
      .fill("Compare my notes on Raft and CAP");
    await page.getByRole("button", { name: "Send" }).click();

    await expect(page.locator(".q-mode")).toHaveText("thinker");
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]).toMatchObject({ mode: "thinker" });
  });
});
