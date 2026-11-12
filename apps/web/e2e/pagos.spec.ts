import { type APIResponse, expect, test } from "@playwright/test";

/**
 * Phase 4 (CONTRACT §14.3, F10): the customer's tokenized billing pages on the site.
 * Data from facturacion's dev fixture (`POST /dev/fixtures/billing`, §17 M13): a held TEST account with a sample
 * subscription, one emitted simulated invoice and an open payment-method link. Needs facturacion running its Phase-4
 * build with simulated payments and PAC (run-e2e.sh checks it).
 */
const FACTURACION = process.env["FACTURACION_URL"] ?? "http://localhost:3016";

test.describe.configure({ mode: "serial", timeout: 120_000 });

interface Fixture {
  accountId: string;
  subscriptionId: string;
  invoiceId: string;
  invoiceToken: string;
  setupId: string;
  setupToken: string;
}
let F: Fixture;

async function ok<T>(res: APIResponse, what: string): Promise<T> {
  if (!res.ok()) throw new Error(`${what} → ${res.status()} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

test.beforeAll(async ({ request }) => {
  const status = await ok<{ paymentsMode: string; pacMode: string }>(await request.get(`${FACTURACION}/api/v1/status`), "status");
  expect(status.paymentsMode, "simulated payments only").toBe("simulated");
  expect(status.pacMode, "simulated PAC only").toBe("simulated");
  F = await ok<Fixture>(await request.post(`${FACTURACION}/api/v1/dev/fixtures/billing`, { data: { company: `TEST E2E pagos ${Date.now().toString(36)}` } }), "fixture");
});

test("payment-method link: card or ACH only, consent, simulated card → registered", async ({ page }) => {
  await page.goto(`/cobro-automatico/${F.setupId}?token=${F.setupToken}`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cobro automático de tus facturas");
  const form = page.getByTestId("setup-form");
  await expect(form.getByRole("radio", { name: "Tarjeta de crédito o débito" })).toBeVisible();
  await expect(form.getByRole("radio", { name: "Débito a tu cuenta bancaria (ACH)" })).toBeVisible();
  await expect(form.getByRole("radio")).toHaveCount(2);
  await expect(form.getByRole("radio", { name: /Yappy/ })).toHaveCount(0);
  await expect(page.getByTestId("yappy-note")).toBeVisible();
  // the authorization is required
  await page.getByTestId("setup-continue").click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByRole("radio", { name: "Tarjeta de crédito o débito" }).check();
  await page.locator("#consent").check();
  await page.getByTestId("setup-continue").click();
  await expect(page.getByTestId("simulated-banner")).toHaveText("Pasarela de prueba: no se cobra dinero real.");
  // since 164d73f a short Select renders as a radiogroup (no <select>): check the radio by value (pattern of 3b06508)
  await page.locator('#behaviour input[type="radio"][value="aprobar"]').check({ force: true });
  await expect(page.locator('#behaviour input[type="radio"][value="aprobar"]')).toBeChecked();
  await page.getByTestId("sim-register").click();
  await expect(page.getByTestId("setup-done")).toContainText("Listo");
});

test("invoice link: CUFE, test notice, pay with Yappy (simulated) → thanks", async ({ page }) => {
  await page.goto(`/factura/${F.invoiceId}?token=${F.invoiceToken}`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Factura ");
  await expect(page.getByTestId("invoice-cufe")).toContainText("Código único de la factura electrónica (CUFE)");
  await expect(page.getByTestId("invoice-cufe")).toContainText("FE-SIM-");
  await expect(page.getByTestId("invoice-cufe").getByRole("link", { name: "Consúltala en la DGI" })).toBeVisible();
  await expect(page.getByTestId("invoice-test")).toHaveText("Documento de prueba sin validez fiscal.");
  await expect(page.getByTestId("invoice-due")).toContainText(/^Vence el \d{1,2} de [a-z]+ de \d{4}$/);
  await expect(page.getByTestId("invoice-status")).toHaveAttribute("data-status", /emitida|vencida/);
  const pdf = await page.request.get(`/api/facturas/${F.invoiceId}?token=${F.invoiceToken}&accion=pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  await page.getByRole("button", { name: "Pagar con Yappy" }).click();
  await expect(page.getByTestId("simulated-banner")).toBeVisible();
  await page.getByRole("button", { name: "Aprobar pago de prueba" }).click();
  await expect(page.getByText("¡Gracias! Registramos tu pago.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("invoice-status")).toHaveAttribute("data-status", "pagada", { timeout: 30_000 });
});

test("wrong token → not found; the pages are not in the sitemap", async ({ page, request }) => {
  const wrong = "0".repeat(48);
  await page.goto(`/factura/${F.invoiceId}?token=${wrong}`);
  await expect(page.getByTestId("invoice-not-found")).toHaveText("No encontramos esta factura. Revisa el enlace o escríbenos por WhatsApp.");
  await page.goto(`/cobro-automatico/${F.setupId}?token=${wrong}`);
  await expect(page.getByTestId("setup-not-found")).toBeVisible();
  const api = await request.get(`/api/facturas/${F.invoiceId}?token=${wrong}`);
  expect(api.status()).toBe(404);
  const sim = await request.post(`/api/cobro-automatico/${F.setupId}?token=${wrong}&accion=simular`, { data: { sessionId: "sim-set:tarjeta:x", outcome: "aprobado" } });
  expect(sim.status()).toBe(404);
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).not.toContain("/factura/");
  expect(sitemap).not.toContain("/cobro-automatico/");
});
