import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

// Desktop only. The real server.mjs serves the pages; every /api/* call is mocked in the
// browser (see tests/mocks.ts), so no request reaches Claude, the embedding API or the vault.
export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: {
    command: "node ../server.mjs",
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    env: {
      PORT: String(PORT),
      NODE_ENV: "test",
      LOG_LEVEL: "error",
      // Never used (the API is mocked), but keep the server away from real data and keys.
      VAULT_PATH: "./.tmp/vault",
      PROFILE_PATH: "./.tmp/profile.json",
      LANCEDB_PATH: "./.tmp/lancedb",
      ANTHROPIC_API_KEY: "unused",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
      EMBEDDING_BASE_URL: "http://127.0.0.1:9",
      EMBEDDING_API_KEY: "unused",
    },
  },
});
