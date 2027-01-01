import { defineConfig } from "@playwright/test";

/**
 * Starts both production builds, so run `npm run build` first. Set
 * PLAYWRIGHT_CHANNEL=msedge or chrome to use an installed browser instead of
 * downloading one with `npx playwright install chromium`.
 */
const channel = process.env.PLAYWRIGHT_CHANNEL;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  use: { baseURL: "http://localhost:3000", ...(channel ? { channel } : {}) },
  webServer: [
    {
      command: "npm run start -w @hireflow/api",
      cwd: "../..",
      url: "http://localhost:4000/api/v1/health",
      env: { AI_MODE: "mock", PORT: "4000", CORS_ORIGINS: "http://localhost:3000" },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "npm run start",
      url: "http://localhost:3000",
      reuseExistingServer: !process.env.CI,
    },
  ],
});
