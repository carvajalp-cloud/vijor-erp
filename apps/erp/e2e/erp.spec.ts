import { expect, test } from "@playwright/test";

/** Phase 2 → A4 (Phase 9): a salesperson logs in through Keycloak, registers a lead and sends a 2027 services proposal in 3 steps. */
const USER = process.env["E2E_USER"] ?? "ventas@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";

test("login → new lead → services proposal sent", async ({ page }) => {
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

  // A4: the wizard (Paquete, Datos, Resumen); ventas prices every step
  await page.getByRole("link", { name: "Nueva propuesta de servicios" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]{36}\/servicios$/);
  await page.getByTestId("preset-negocio_seguro").click();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByLabel("Usuarios de Microsoft 365").fill("8");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByTestId("block-mrc")).toContainText("US$124.12 al mes", { timeout: 20_000 });
  await expect(page.getByTestId("block-nrc")).toContainText("US$133.75 una sola vez");
  await expect(page.getByTestId("services-formulas")).toContainText("US$133.75 + US$124.12 = US$257.87");
  await expect(page.getByTestId("services-formulas")).toContainText("US$133.75 + 12 × US$124.12 = US$1623.19");
  await page.getByTestId("send-whatsapp").click();
  await page.waitForURL(/\/servicios\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByText("Enviada").first()).toBeVisible();
  // the salesperson never sees cost or margin
  await expect(page.getByText("Margen mensual")).toHaveCount(0);

  await page.getByRole("link", { name: /^← / }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]{36}$/);

  // and the pipeline moved
  await expect(page.locator("span.pill", { hasText: "Cotizado" }).first()).toBeVisible();
});
