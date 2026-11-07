import { defineConfig, devices } from "@playwright/test";

/** ERP e2e: login through Keycloak, create a lead, quote it. Runs in the Playwright container on the dev server (tools/e2e/run-e2e.sh erp). */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: process.env["CI"] ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: { baseURL: process.env["E2E_BASE_URL"] ?? "http://localhost:3101", trace: "retain-on-failure", locale: "es-PA", timezoneId: "America/Panama" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
