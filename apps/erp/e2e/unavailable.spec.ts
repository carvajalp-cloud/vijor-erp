import { type Page, expect, test } from "@playwright/test";

/**
 * REQ-17 fallback (trap #54): with monitoreo stopped the ERP says "servicio no disponible" instead of empty panels.
 * Tagged @monitoreo-down: playwright.config.ts runs these tests only with E2E_MONITOREO_DOWN=1, and never otherwise.
 * The gate runs them while monitoreo is down: `killport 3014; E2E_MONITOREO_DOWN=1 bash tools/e2e/run-e2e.sh erp`.
 */
const USER = process.env["E2E_DESK_USER"] ?? "coordinador@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const MESA_URL = process.env["MESA_URL"] ?? "http://localhost:3013";

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
}

test("@monitoreo-down /monitoreo says so and the dashboard keeps working", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();

  await page.goto("/monitoreo");
  await expect(page.getByRole("heading", { name: "Monitoreo", exact: true })).toBeVisible();
  await expect(page.getByTestId("unavailable").first()).toBeVisible();
  await expect(page.getByTestId("unavailable").first()).toContainText("servicio no disponible");

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
});

test("@monitoreo-down an rmm ticket shows its monitoring panel as unavailable", async ({ page, request }) => {
  // mesa runs with AUTH_DISABLED=true on the dev server; the demo creates rmm tickets (step 9)
  const res = await request.get(`${MESA_URL}/api/v1/tickets?channel=rmm&limit=1`);
  expect(res.ok(), `GET ${MESA_URL}/api/v1/tickets?channel=rmm → ${res.status()}`).toBeTruthy();
  const [ticket] = (await res.json()) as { id: string; number: string }[];
  test.skip(!ticket, "mesa has no rmm ticket yet (run the demo first)");
  if (!ticket) return;

  await login(page);
  await page.goto(`/tickets/${ticket.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(ticket.number);
  await expect(page.getByTestId("ticket-monitoring").getByTestId("unavailable")).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
});
