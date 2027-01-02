import { expect, test } from "@playwright/test";
import { CHAT, mockApi } from "./mocks";

test("the sidebar lists saved chats and its toggle is remembered", async ({
  page,
}) => {
  await mockApi(page, { chats: [CHAT] });
  await page.goto("/");

  const sidebar = page.getByRole("navigation", { name: "Chats" });
  await expect(sidebar.getByText("Today")).toBeVisible();
  await expect(sidebar.getByRole("link", { name: CHAT.title })).toHaveAttribute(
    "href",
    `/?chat=${CHAT.id}`,
  );

  const toggle = page.getByRole("button", { name: "Toggle chat history" });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar).toBeHidden();

  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar).toBeHidden();
});

test("the theme button cycles light, dark and festive", async ({ page }) => {
  await mockApi(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  const html = page.locator("html");
  const theme = page.locator("#theme");
  await expect(html).toHaveAttribute("data-theme", "light");
  await theme.click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await theme.click();
  await expect(html).toHaveClass(/festive/);
  await theme.click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(html).not.toHaveClass(/festive/);

  await page.reload(); // remembered
  await expect(html).toHaveAttribute("data-theme", "light");
});

test("hover shows the app's own tooltip", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");

  await page.getByRole("button", { name: "Toggle chat history" }).hover();
  await expect(
    page.getByRole("tooltip").filter({ hasText: "Chat history" }),
  ).toBeVisible();
});

test("the profile and usage pages load with the header nav", async ({
  page,
}) => {
  await mockApi(page);
  for (const path of ["/profile", "/usage"]) {
    await page.goto(path);
    const nav = page.getByRole("navigation", { name: "App" });
    await expect(nav.getByRole("link", { name: "chat" })).toBeVisible();
  }
});
