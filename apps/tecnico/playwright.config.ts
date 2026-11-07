import { defineConfig, devices } from "@playwright/test";

/**
 * Technician PWA e2e (CONTRACT §10.7): Keycloak login, offline check-in synced on reconnect, equipment, installability.
 * Runs in the Playwright container on the dev server against `next start` (tools/e2e/run-e2e.sh tecnico); the dev
 * services run with AUTH_DISABLED=true. One worker: the specs log in through the same Keycloak and share mesa data.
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
    baseURL: process.env["E2E_BASE_URL"] ?? "http://localhost:3103",
    trace: "retain-on-failure",
    locale: "es-PA",
    timezoneId: "America/Panama",
  },
  projects: [
    {
      name: "mobile-chromium",
      use: {
        ...devices["Pixel 7"],
        permissions: ["geolocation"],
        geolocation: { latitude: 8.9824, longitude: -79.5199 },
        serviceWorkers: "allow",
      },
    },
  ],
});
