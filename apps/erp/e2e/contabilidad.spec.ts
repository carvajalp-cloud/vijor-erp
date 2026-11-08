import { readFileSync } from "node:fs";

import { type Page, expect, test } from "@playwright/test";

/**
 * Phase 6 (CONTRACT §17.3, §13.3): the accountant (`contador`) sees Contabilidad and not Mercadeo, downloads the
 * journal of the current month through the ERP route handler (UTF-8 BOM + the exact §10 header, CRLF) and sees the
 * chart-review banner. Needs contabilidad (3017) running its Phase-6 build; the download writes one `export_log` row.
 */
const USER = process.env["E2E_CONTADOR_USER"] ?? "contador@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const JOURNAL_HEADER =
  "Fecha,Asiento,Período,Tipo,Documento,Número fiscal,Tercero,RUC,DV,Código de cuenta,Cuenta,Débito,Crédito,Descripción,Documento de prueba,Registro tardío";

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
}

test.describe("contabilidad en el ERP", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test("contador ve Contabilidad y no Mercadeo", async ({ page }) => {
    const nav = page.locator("aside nav");
    await expect(nav.getByRole("link", { name: "Contabilidad", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Mercadeo", exact: true })).toHaveCount(0);
    await nav.getByRole("link", { name: "Contabilidad", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Contabilidad" })).toBeVisible();
    await expect(page.getByTestId("conta-tabs")).toBeVisible();
  });

  test("Exportar › Diario descarga un CSV con BOM y el encabezado exacto", async ({ page }) => {
    await page.goto("/contabilidad?tab=exportar");
    const panel = page.getByTestId("export-diario");
    await expect(panel).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), panel.getByRole("button", { name: "Descargar CSV" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^vijor-diario-\d{4}-\d{2}_\d{4}-\d{2}(-provisional)?\.csv$/);
    const path = await download.path();
    const bytes = readFileSync(path);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.subarray(3).toString("utf8");
    expect(text.split("\r\n")[0]).toBe(JOURNAL_HEADER);
    expect(text.endsWith("\r\n")).toBe(true);
  });

  test("Plan de cuentas muestra el aviso de revisión del contador", async ({ page }) => {
    await page.goto("/contabilidad?tab=plan");
    await expect(page.getByTestId("chart-review")).toHaveText("Plan de cuentas inicial: pendiente revisión del contador.");
    await expect(page.getByTestId("chart-table")).toBeVisible();
    await expect(page.getByTestId("role-mapping")).toBeVisible();
  });
});
