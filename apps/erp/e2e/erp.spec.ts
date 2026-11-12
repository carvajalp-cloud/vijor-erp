import { expect, test } from "@playwright/test";

/** Phase 2: a salesperson logs in through Keycloak, registers a lead, prices and sends a quote. */
const USER = process.env["E2E_USER"] ?? "ventas@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";

test("login → new lead → quote sent", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("login").click();
  // Keycloak login page
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();

  await page.goto("/leads/new");
  const name = `E2E Lead ${Date.now().toString(36)}`;
  await page.getByLabel("Nombre").fill(name);
  await page.getByLabel("Empresa").fill("E2E Empresa, S.A.");
  await page.getByLabel("WhatsApp / teléfono").fill("6112-4242");
  // "Correo" is also one of the lead-source buttons (radios): the e-mail field is the textbox
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill("e2e@empresa.test");
  await page.getByLabel("Usuarios (aprox.)").fill("12");
  await page.getByRole("button", { name: "Crear lead" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(name);

  // the quoter prices live from ventas
  await expect(page.getByTestId("quote-monthly")).toContainText("$", { timeout: 20_000 });
  await page.getByTestId("send-quote").click();
  await expect(page.locator("table.data").filter({ hasText: "COT-" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Enviada").first()).toBeVisible();

  // and the pipeline moved
  await expect(page.locator("span.pill", { hasText: "Cotizado" }).first()).toBeVisible();
});
