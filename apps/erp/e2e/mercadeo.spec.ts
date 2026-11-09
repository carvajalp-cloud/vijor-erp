import { type Page, expect, test } from "@playwright/test";

/**
 * Phase 6 (CONTRACT §17.3, §13.3): `ventas` sees Mercadeo and not Contabilidad; a campaign created by `ventas` shows
 * no "Aprobar" button (approval is admin-only) and is cancelled again by the test; an admin sees the Atribución table
 * with the §10.8 headers. Needs mercadeo (3018) running its Phase-6 build. The campaign's segment only matches
 * companies starting with "TEST E2E " and it is never approved, so nothing is sent.
 */
const VENTAS = process.env["E2E_USER"] ?? "ventas@vijor.test";
const ADMIN = process.env["E2E_ADMIN_USER"] ?? "admin@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";

async function login(page: Page, user: string): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(user);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
}

test.describe("mercadeo en el ERP", () => {
  test("ventas ve Mercadeo y no Contabilidad", async ({ page }) => {
    await login(page, VENTAS);
    const nav = page.locator("aside nav");
    await expect(nav.getByRole("link", { name: "Mercadeo", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Contabilidad", exact: true })).toHaveCount(0);
    await nav.getByRole("link", { name: "Mercadeo", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Mercadeo" })).toBeVisible();
    await expect(page.getByTestId("merc-tabs")).toBeVisible();
  });

  test("una campaña creada por ventas no muestra «Aprobar»", async ({ page }) => {
    await login(page, VENTAS);
    await page.goto("/mercadeo?tab=campanas");
    const form = page.getByTestId("new-campaign");
    const code = `e2e-${Date.now().toString(36)}`;
    await form.getByLabel("Código", { exact: true }).fill(code);
    await form.getByLabel("Nombre", { exact: true }).fill(`TEST E2E campaña ${code}`);
    await form.locator("#c-ch-whatsapp").check();
    await form.getByLabel("Segmento", { exact: true }).locator('input[type="radio"][value="leads"]').check({ force: true });
    await form.getByLabel("La empresa empieza con", { exact: true }).fill("TEST E2E ");
    await form.getByRole("button", { name: "Crear campaña" }).click();
    await page.waitForURL(/\/mercadeo\/campanas\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(code);
    await expect(page.locator("span.pill", { hasText: "Borrador" })).toBeVisible();
    await expect(page.getByTestId("message-whatsapp")).toBeVisible();
    await expect(page.getByRole("button", { name: "Aprobar" })).toHaveCount(0);
    await expect(page.getByTestId("campaign-approve")).toHaveCount(0);
    // leave nothing open: cancel the draft
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Cancelar campaña" }).click();
    await expect(page.locator("span.pill", { hasText: "Cancelada" })).toBeVisible();
  });

  test("Atribución muestra la tabla con los encabezados del CSV", async ({ page }) => {
    await login(page, ADMIN);
    await page.goto("/mercadeo?tab=atribucion");
    const table = page.getByTestId("attribution-table");
    await expect(table).toBeVisible();
    for (const h of ["Grupo", "Leads", "Visitas solicitadas", "Cotizaciones", "Contratos firmados", "Mensualidad firmada", "Facturado sin ITBMS", "Cobrado"]) {
      await expect(table.getByRole("columnheader", { name: h, exact: true })).toBeVisible();
    }
    await expect(page.getByText("Atribución a un solo contacto.", { exact: false })).toBeVisible();
  });
});
