import { expect, test } from "@playwright/test";

/**
 * Phase 2 public flow (+ A1 signature evidence): the customer opens the quote link, accepts with the legal data,
 * the contract is generated, the code arrives by WhatsApp only (notificaciones log, simulated) and the contract is
 * signed with the identity document, the role and the three declarations served by ventas.
 * The quote is created through the ventas API directly (dev server, AUTH_DISABLED).
 */
const VENTAS = process.env["VENTAS_URL"] ?? "http://localhost:3011";
const NOTIF = process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015";

test("quote acceptance → contract → OTP → signature with the A1 evidence", async ({ page, request }) => {
  const lead = await (await request.post(`${VENTAS}/api/v1/leads/manual`, { data: { name: `E2E Firma ${Date.now().toString(36)}`, company: "E2E Firma, S.A.", phone: "6112-4242", email: "firma@e2e.test", need: "soporte" } })).json();
  const quote = await (await request.post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, { data: { supportPlanCode: "negocio", users: 15 } })).json();
  await request.post(`${VENTAS}/api/v1/quotes/${quote.id}/send`);
  const full = await (await request.get(`${VENTAS}/api/v1/quotes/${quote.id}`)).json();

  await page.goto(`/cotizacion/${quote.id}?token=${full.token}`);
  await expect(page.getByTestId("quote-monthly")).toContainText("$401.25");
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
  const contractId = /\/firma\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  await expect(page.getByTestId("contract-summary")).toContainText("E2E Firma, S.A.");
  await expect(page.getByTestId("document-hash")).toContainText("SHA-256");
  // A1 (D19): the code goes to the verified WhatsApp only; no e-mail button unless staff allow it
  await expect(page.getByTestId("otp-email")).toHaveCount(0);
  await expect(page.getByTestId("otp-whatsapp-only")).toBeVisible();
  await page.getByTestId("otp-whatsapp").click();
  await expect(page.getByTestId("otp-sent")).toBeVisible();

  // the code travels ventas → notificaciones (simulated WhatsApp) → message log
  let code: string | undefined;
  for (let i = 0; i < 20 && !code; i++) {
    await page.waitForTimeout(1000);
    const messages = (await (await request.get(`${NOTIF}/api/v1/messages?templateCode=firma_otp&limit=50`)).json()) as { templateCode: string | null; body: string; correlation?: { contractId?: string } | null }[];
    const otp = messages.find((m) => m.templateCode === "firma_otp" && (!contractId || m.correlation?.contractId === contractId)) ?? messages.find((m) => m.templateCode === "firma_otp");
    code = otp ? /\b(\d{6})\b/.exec(otp.body)?.[1] : undefined;
  }
  expect(code).toBeDefined();
  await page.getByLabel("Código de 6 dígitos").fill(code!);
  await page.getByLabel("Tu nombre completo").fill("Ana Pérez");
  // since 164d73f a short Select renders as a radiogroup (no <select>): check the radio by value (pattern of 3b06508)
  await page.locator('#signerIdType input[type="radio"][value="cedula"]').check({ force: true });
  await expect(page.locator('#signerIdType input[type="radio"][value="cedula"]')).toBeChecked();
  await page.getByLabel("Número de documento").fill("8-123-4567");
  await page.getByLabel("Tu cargo en la empresa").fill("Gerente general");
  await page.getByLabel(/He leído el contrato/).check();
  await page.getByLabel(/Declaro que tengo facultades/).check();
  await page.getByLabel(/Autorizo expresamente/).check();
  await page.getByTestId("sign-button").click();
  await expect(page.getByTestId("contract-signed")).toBeVisible({ timeout: 60_000 });
});

test("the signing form asks for the three declarations before calling ventas", async ({ page, request }) => {
  const lead = await (await request.post(`${VENTAS}/api/v1/leads/manual`, { data: { name: `E2E Casillas ${Date.now().toString(36)}`, company: "E2E Casillas, S.A.", phone: "6112-4242", email: "casillas@e2e.test", need: "soporte" } })).json();
  const quote = await (await request.post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, { data: { supportPlanCode: "basico", users: 3 } })).json();
  const sent = await (await request.post(`${VENTAS}/api/v1/quotes/${quote.id}/send`)).json();
  const accepted = await (
    await request.post(`${VENTAS}/api/v1/quotes/${quote.id}/public/accept?token=${sent.token}`, {
      data: { company: "E2E Casillas, S.A.", ruc: "155700001-1-2020", dv: "46", legalRepresentative: "Ana Pérez", billingEmail: "casillas@e2e.test", whatsapp: "6112-4242", sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }], consent: true, turnstileToken: "e2e" },
    })
  ).json();
  await page.goto(`/firma/${accepted.contractId}?token=${accepted.contractToken}`);
  await page.getByLabel("Código de 6 dígitos").fill("123456");
  await page.getByLabel("Tu nombre completo").fill("Ana Pérez");
  await page.getByLabel("Número de documento").fill("8-123-4567");
  await page.getByLabel("Tu cargo en la empresa").fill("Gerente general");
  await page.getByLabel(/He leído el contrato/).check();
  await page.getByTestId("sign-button").click();
  await expect(page.getByText("Para firmar debes marcar las tres casillas.")).toBeVisible();
  await expect(page.getByTestId("contract-signed")).toHaveCount(0);
});
