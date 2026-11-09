import { expect, test } from "@playwright/test";

/** Phase 3 (REQ-17): a coordinator logs in through Keycloak, registers a manual ticket, replies to the customer and resolves it. */
const USER = process.env["E2E_DESK_USER"] ?? "coordinador@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";

test("login → manual ticket → reply → resolve", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("login").click();
  // Keycloak login page
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
  // the dashboard's help-desk section
  await expect(page.getByRole("heading", { name: "Mesa de ayuda" })).toBeVisible();

  const stamp = Date.now().toString(36);
  await page.goto("/tickets/new");
  await page.getByLabel("Asunto").fill(`E2E impresora no imprime ${stamp}`);
  await page.getByLabel("Nombre del contacto").fill("E2E Cliente");
  await page.getByLabel("WhatsApp del contacto").fill("6112-0000");
  await page.getByRole("button", { name: "Crear ticket" }).click();
  await page.waitForURL(/\/tickets\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("TK-");

  // the staff reply goes to the contact's WhatsApp and lands on the timeline
  const reply = `E2E ya estamos revisando la impresora ${stamp}`;
  await page.getByLabel("Respuesta al cliente", { exact: true }).fill(reply);
  await page.getByRole("button", { name: "Enviar respuesta" }).click();
  await expect(page.getByTestId("ticket-event").filter({ hasText: reply })).toBeVisible();

  await page.getByLabel("Código de resolución").locator('input[type="radio"][value="resuelto_remoto"]').check({ force: true });
  await page.getByRole("button", { name: "Resolver ticket" }).click();
  await expect(page.locator("span.pill", { hasText: "Resuelto" }).first()).toBeVisible();
});
