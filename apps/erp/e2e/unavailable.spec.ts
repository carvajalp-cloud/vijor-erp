import { type Page, expect, test } from "@playwright/test";

import { NETOPS_UNAVAILABLE } from "../src/lib/flags";

/**
 * REQ-17 fallback (trap #54): with integraciones stopped the ERP says "servicio no disponible" instead of empty panels,
 * and the NetOps-dependent promises stay locked with "Integración con Vijor NetOps no disponible" (Phase 8, §6.12 row 2).
 * Tagged @integraciones-down: playwright.config.ts runs these tests only with E2E_INTEGRACIONES_DOWN=1, and never
 * otherwise. The gate runs them while integraciones is down: `killport 3014; E2E_INTEGRACIONES_DOWN=1 bash tools/e2e/run-e2e.sh erp`.
 */
const USER = process.env["E2E_ADMIN_USER"] ?? "admin@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
}

test("@integraciones-down /integraciones says so and the dashboard keeps working", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
  // the home card of the module says it too, without blanking the other modules
  await expect(page.getByTestId("module-integraciones").getByTestId("unavailable")).toContainText("servicio no disponible");

  await page.goto("/integraciones");
  await expect(page.getByRole("heading", { name: "Integraciones", exact: true })).toBeVisible();
  await expect(page.getByTestId("unavailable").first()).toBeVisible();
  await expect(page.getByTestId("unavailable").first()).toContainText("servicio no disponible");

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
});

test("@integraciones-down the NetOps promises stay locked in the catalogue", async ({ page }) => {
  await login(page);
  await page.goto("/catalogo");
  for (const key of ["monitoreo_antivirus", "confidencialidad_bitacora"]) {
    const flag = page.getByTestId(`flag-${key}`);
    await expect(flag).toContainText(NETOPS_UNAVAILABLE);
    await expect(flag.getByRole("button", { name: "Encender" })).toBeDisabled();
  }
  // the rest of the catalogue keeps working
  await expect(page.getByRole("heading", { name: "Planes y precios" })).toBeVisible();
});
