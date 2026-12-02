import fs from "node:fs";
import path from "node:path";
import { chromium, defineConfig, devices } from "@playwright/test";

function resolveLocalChromiumPath(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) {
    return undefined;
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    return undefined;
  }
  const msPlaywrightDir = path.join(localAppData, "ms-playwright");
  if (!fs.existsSync(msPlaywrightDir)) {
    return undefined;
  }
  const candidates = fs
    .readdirSync(msPlaywrightDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("chromium-"))
    .map((entry) =>
      path.join(msPlaywrightDir, entry.name, "chrome-win64", "chrome.exe")
    )
    .filter((exePath) => fs.existsSync(exePath))
    .sort()
    .reverse();

  return candidates[0];
}

const executablePath = resolveLocalChromiumPath();

export default defineConfig({
  testDir: "./tests/e2e-auth",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3101",
    trace: "off",
    screenshot: "off",
    video: "off",
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3101",
    url: "http://127.0.0.1:3101/api/v1/health",
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      APP_ENV: "test",
      APP_ORIGIN: "http://127.0.0.1:3101",
      SIGNUP_MODE: "open",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      DB_ALLOWED_TEST_TARGETS: process.env.DB_ALLOWED_TEST_TARGETS ?? "",
      DB_PRODUCTION_TARGETS: process.env.DB_PRODUCTION_TARGETS ?? "",
      CRON_SECRET:
        process.env.CRON_SECRET ??
        "ci-test-only-cron-secret-value-at-least-32-chars-0001",
      CSRF_SECRET:
        process.env.CSRF_SECRET ??
        "ci-test-only-csrf-secret-value-at-least-32-chars-0002",
      RATE_LIMIT_HMAC_SECRET:
        process.env.RATE_LIMIT_HMAC_SECRET ??
        "ci-test-only-rate-limit-hmac-secret-32-chars-0003",
      INGEST_HMAC_SECRET:
        process.env.INGEST_HMAC_SECRET ??
        "ci-test-only-ingest-hmac-secret-value-32-chars-0004",
    },
  },
});
