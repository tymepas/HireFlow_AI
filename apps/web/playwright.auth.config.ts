import { defineConfig } from "@playwright/test";

/**
 * Signs in through a real browser, against the real API and a local stand-in for
 * Supabase. Uses its own ports, and `next dev`, because the public Supabase
 * settings are fixed when the site is built. Stop `npm run dev` before running it.
 */
const channel = process.env.PLAYWRIGHT_CHANNEL;

export default defineConfig({
  testDir: "e2e-auth",
  forbidOnly: !!process.env.CI,
  workers: 1,
  use: { baseURL: "http://localhost:3100", ...(channel ? { channel } : {}) },
  webServer: [
    {
      command: "npx tsx test/support/e2e-server.ts",
      cwd: "../api",
      url: "http://localhost:4100/api/v1/health",
      reuseExistingServer: false,
    },
    {
      command: "npx next dev --port 3100",
      url: "http://localhost:3100/sign-in",
      env: {
        NEXT_PUBLIC_API_URL: "http://localhost:4100",
        NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54399",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      },
      reuseExistingServer: false,
    },
  ],
});
