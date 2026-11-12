import { defineConfig, devices } from "@playwright/test";

/**
 * ERP e2e: Keycloak login, lead → quote (erp.spec.ts), manual ticket → reply → resolve (tickets.spec.ts). Runs in the
 * Playwright container on the dev server (tools/e2e/run-e2e.sh erp). Tests tagged @integraciones-down
 * (unavailable.spec.ts) run only with E2E_INTEGRACIONES_DOWN=1 while integraciones is stopped, and are left out of
 * every other run. Every run first checks that notificaciones is in simulated mode (N30, e2e/global-setup.ts) and
 * aborts otherwise.
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env["CI"] ? 1 : 0,
  ...(process.env["E2E_INTEGRACIONES_DOWN"] ? { grep: /@integraciones-down/ } : { grepInvert: /@integraciones-down/ }),
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: { baseURL: process.env["E2E_BASE_URL"] ?? "http://localhost:3101", trace: "retain-on-failure", locale: "es-PA", timezoneId: "America/Panama" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
