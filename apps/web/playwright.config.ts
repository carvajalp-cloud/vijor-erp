import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a running site (default http://localhost:3100) with the
 * dev stack + catalogo/ventas/mesa up. On the server they run inside the official
 * Playwright container (see docs/runbooks/dev.md § e2e) so nothing is installed globally.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: process.env["CI"] ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: process.env["E2E_BASE_URL"] ?? "http://localhost:3100",
    trace: "retain-on-failure",
    locale: "es-PA",
    timezoneId: "America/Panama",
  },
  projects: [{ name: "mobile-chromium", use: { ...devices["Pixel 7"] } }],
});
