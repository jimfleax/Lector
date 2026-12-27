import { defineConfig, devices } from "@playwright/test";

const apiPort = 3001;
const webPort = 4173;
const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
const webBaseUrl = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: webBaseUrl,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "pnpm --filter @lector/api start",
      url: `${apiBaseUrl}/api/v1/health/live`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        NODE_ENV: "test",
        PORT: String(apiPort),
        API_BASE_URL: apiBaseUrl,
        WEB_ORIGIN: webBaseUrl,
      },
    },
    {
      command: `pnpm --filter @lector/web preview --port ${webPort} --strictPort --host 127.0.0.1`,
      url: webBaseUrl,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
