import { expect, test } from "@playwright/test";

/**
 * Phase 2 public flow: the customer opens the quote link, accepts with the legal data, the contract is
 * generated, the code arrives (notificaciones log, simulated WhatsApp) and the contract is signed.
 * The quote is created through the ventas API directly (dev server, AUTH_DISABLED).
 */
const VENTAS = process.env["VENTAS_URL"] ?? "http://localhost:3011";
const NOTIF = process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015";

test("quote acceptance → contract → OTP → signature", async ({ page, request }) => {
  const lead = await (await request.post(`${VENTAS}/api/v1/leads/manual`, { data: { name: `E2E Firma ${Date.now().toString(36)}`, company: "E2E Firma, S.A.", phone: "6112-4242", email: "firma@e2e.test", need: "soporte" } })).json();
  const quote = await (await request.post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, { data: { supportPlanCode: "negocio", users: 15 } })).json();
  await request.post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
  const full = await (await request.get(`${VENTAS}/api/v1/quotes/${quote.id}`)).json();

  await page.goto(`/cotizacion/${quote.id}?token=${full.token}`);
  await expect(page.getByTestId("quote-monthly")).toContainText("$321");
  const form = page.getByTestId("quote-accept-form");
  await form.getByLabel("Razón social").fill("E2E Firma, S.A.");
  await form.getByLabel("RUC").fill("155700000-1-2020");
  await form.getByLabel("DV").fill("45");
  await form.getByLabel("Representante legal").fill("Ana Pérez");
  await form.getByLabel("WhatsApp del contacto").fill("6112-4242");
  await form.getByLabel("Correo para facturas").fill("firma@e2e.test");
  await form.getByLabel("Dirección de la sede").fill("Calle 50, San Francisco, oficina 3");
  await form.getByLabel(/Acepto que Vijor Networks/).check();
  await page.waitForTimeout(1500); // Turnstile test key
  await form.getByRole("button", { name: "Aceptar y generar el contrato" }).click();

  await page.waitForURL(/\/firma\/[0-9a-f-]{36}\?token=/, { timeout: 60_000 });
  await expect(page.getByTestId("contract-summary")).toContainText("E2E Firma, S.A.");
  await page.getByTestId("otp-whatsapp").click();
  await expect(page.getByTestId("otp-sent")).toBeVisible();

  // the code travels ventas → notificaciones (simulated WhatsApp) → message log
  let code: string | undefined;
  for (let i = 0; i < 20 && !code; i++) {
    await page.waitForTimeout(1000);
    const messages = (await (await request.get(`${NOTIF}/api/v1/messages?limit=20`)).json()) as { templateCode: string | null; body: string; at: string }[];
    const otp = messages.find((m) => m.templateCode === "firma_otp");
    code = otp ? /\b(\d{6})\b/.exec(otp.body)?.[1] : undefined;
  }
  expect(code).toBeDefined();
  await page.getByLabel("Código de 6 dígitos").fill(code!);
  await page.getByLabel("Tu nombre completo").fill("Ana Pérez");
  await page.getByLabel(/He leído el contrato/).check();
  await page.getByTestId("sign-button").click();
  await expect(page.getByTestId("contract-signed")).toBeVisible({ timeout: 60_000 });
});
