import { defineConfig, devices } from "@playwright/test";

/**
 * Customer portal e2e (Phase 5, CONTRACT §16.3): runs in the Playwright container on the dev server against
 * `next start -p 3102` (tools/e2e/run-e2e.sh portal); the dev services run with AUTH_DISABLED=true.
 * One worker: the specs sign in through the same Keycloak and share service data.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env["CI"] ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: process.env["E2E_BASE_URL"] ?? "http://localhost:3102",
    trace: "retain-on-failure",
    locale: "es-PA",
    timezoneId: "America/Panama",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
