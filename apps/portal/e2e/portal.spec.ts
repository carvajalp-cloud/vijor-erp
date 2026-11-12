import { randomUUID } from "node:crypto";

import { type APIRequestContext, expect, test } from "@playwright/test";

import { type Fixtures, accessLog, fixtures, login } from "./fixtures";

/**
 * Phase 5 — customer portal (CONTRACT §16.3): Keycloak login as the fixture user A, Inicio, tickets (create → detail →
 * reply), invoices (PDF, "Ver y pagar", payment method), equipment, Microsoft 365 alta (password once) and baja, the
 * bitácora, monthly reports and the tokenized report link (the HTML page records nothing, only the PDF download does).
 */
test.describe.configure({ mode: "serial" });

let api: APIRequestContext;
let fx: Fixtures;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000);
  api = await playwright.request.newContext();
  fx = await fixtures(api);
});

test.afterAll(async () => {
  await api.dispose();
});

test("Inicio greets the account and shows its cards", async ({ page }) => {
  await login(page, fx.a.email);
  await expect(page.getByRole("heading", { name: `Hola, ${fx.a.company}` })).toBeVisible();
  await expect(page.getByText("Tickets abiertos")).toBeVisible();
  await expect(page.getByText("Saldo pendiente")).toBeVisible();
  await expect(page.getByText("Último reporte")).toBeVisible();
  await expect(page.getByTestId("last-report")).toHaveAttribute("href", /^\/api\/descargas\/reportes\//);
  // Microsoft 365 is in the menu: A's tenant is linked
  await expect(page.getByTestId("nav-microsoft-365").first()).toBeVisible();
});

test("a ticket is opened, read and answered from the portal", async ({ page }) => {
  await login(page, fx.a.email);
  await page.goto("/tickets/nuevo");
  const subject = `TEST E2E No imprime la impresora ${randomUUID().slice(0, 6)}`;
  await page.getByLabel("Asunto").fill(subject);
  await page.getByLabel("Describe el problema").fill("TEST E2E La impresora de recepción no imprime desde esta mañana.");
  await page.getByTestId("ticket-submit").click();
  await page.waitForURL(/\/tickets\/[0-9a-f-]{36}\?creado=1$/);
  await expect(page.getByTestId("ticket-created")).toContainText(/Abrimos tu ticket TK-\d{4}-\d{4}\. Te escribiremos por WhatsApp con cada novedad\./);
  await expect(page.getByRole("heading", { name: new RegExp(subject) })).toBeVisible();
  await expect(page.getByTestId("event-in").first()).toBeVisible();

  const reply = `TEST E2E Ya la reinicié y sigue igual ${randomUUID().slice(0, 6)}`;
  await page.getByPlaceholder("Escribe tu mensaje").fill(reply);
  await page.getByTestId("reply-submit").click();
  await expect(page.getByTestId("ticket-timeline").getByText(reply)).toBeVisible();

  await page.goto("/tickets?estado=abiertos");
  await expect(page.getByTestId("tickets-table").getByText(subject)).toBeVisible();
});

test("invoices: list, PDF, 'Ver y pagar' and the payment method page", async ({ page }) => {
  await login(page, fx.a.email);
  await page.goto("/facturas");
  await expect(page.getByRole("heading", { name: "Tus facturas" })).toBeVisible();
  await expect(page.getByText("Total (ITBMS incluido)").first()).toBeVisible();
  await expect(page.getByText("¿Pagas con Yappy? Usa «Ver y pagar» en cada factura.")).toBeVisible();
  const row = page.getByTestId("invoice-row").first();
  await expect(row).toBeVisible();
  await expect(row.getByText("Documento de prueba sin validez fiscal")).toBeVisible();

  const pdfHref = await row.getByTestId("invoice-pdf").getAttribute("href");
  expect(pdfHref).toMatch(/^\/api\/facturas\/[0-9a-f-]{36}\/pdf$/);
  const pdf = await page.request.get(pdfHref ?? "");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

  const pay = page.getByTestId("invoice-pay").first();
  if ((await pay.count()) > 0) await expect(pay).toHaveAttribute("href", /^https?:\/\/[^/]+\/factura\/[0-9a-f-]{36}\?token=/);

  await page.getByTestId("payment-setup").click();
  await page.waitForURL(/\/cobro-automatico\/[0-9a-f-]{36}\?token=/, { timeout: 30_000 });
});

test("equipment page: mesa's register only, no live monitoring (Phase 8)", async ({ page }) => {
  await login(page, fx.a.email);
  await page.goto("/equipos");
  await expect(page.getByRole("heading", { name: "Tus equipos" })).toBeVisible();
  await expect(page.getByTestId("equipment-intro")).toHaveText("Aquí ves los equipos registrados en tu cuenta, incluidos los que te prestamos en comodato.");
  await expect(page.getByTestId("unavailable")).toHaveCount(0);
  // live state, backups and links left for Vijor NetOps
  await expect(page.getByTestId("links")).toHaveCount(0);
  await expect(page.getByTestId("monitoring-simulated")).toHaveCount(0);
  await expect(page.getByText("Último respaldo")).toHaveCount(0);
});

test("Microsoft 365: alta shows the password once, baja blocks the user; the bitácora shows the change", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, fx.a.email);
  await page.goto("/microsoft-365");
  await expect(page.getByRole("heading", { name: "Usuarios de Microsoft 365" })).toBeVisible();
  await expect(page.getByTestId("m365-counts")).toContainText(/usuarios con licencia · \d+ licencias libres/);

  const alias = `e2e-${randomUUID().slice(0, 8)}`;
  const upn = `${alias}@${fx.a.domain ?? ""}`;
  await page.getByLabel("Nombre", { exact: false }).first().fill("Prueba");
  await page.getByLabel("Apellido").fill("E2E");
  await page.getByLabel("Usuario").fill(alias);
  await expect(page.getByText(`Su correo será ${upn}`)).toBeVisible();
  await page.getByTestId("m365-alta-submit").click();
  const panel = page.getByTestId("m365-password");
  await expect(panel).toBeVisible({ timeout: 40_000 });
  await expect(panel).toContainText(`Contraseña temporal de ${upn}:`);
  await expect(panel).toContainText("Cópiala ahora: no la volveremos a mostrar.");
  // never the "created but the password was lost" line on a normal alta (§19 B5)
  await expect(page.getByText("no pudimos mostrarte la contraseña")).toHaveCount(0);
  const user = page.locator(`[data-testid="m365-user"][data-upn="${upn}"]`);
  await expect(user).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("m365-password")).toHaveCount(0);
  await expect(page.getByText("Contraseña temporal de")).toHaveCount(0);

  await page.locator(`[data-testid="m365-user"][data-upn="${upn}"]`).getByTestId("m365-disable").click();
  await expect(page.getByTestId("m365-confirm")).toContainText(`¿Seguro que quieres dar de baja a ${upn}?`);
  await page.getByTestId("m365-confirm-yes").click();
  await expect(page.getByTestId("m365-notice")).toContainText(`Listo: ${upn} quedó dado de baja.`, { timeout: 50_000 });
  await expect(page.locator(`[data-testid="m365-user"][data-upn="${upn}"]`)).toContainText("Bloqueado");

  // the access log has both changes (reportes consumes clientes.microsoft.usuario_cambiado)
  await expect.poll(async () => (await accessLog(api, fx.a)).filter((r) => r.source === "m365" && r.resourceLabel === upn).length, { timeout: 60_000 }).toBe(2);
  await page.goto("/bitacora");
  await expect(page.getByRole("heading", { name: "Bitácora de accesos" })).toBeVisible();
  await expect(page.getByTestId("bitacora-table")).toContainText(`dio de alta a ${upn} en Microsoft 365`);
  await expect(page.getByTestId("bitacora-table")).toContainText(`dio de baja a ${upn} en Microsoft 365`);
  await expect(page.getByTestId("bitacora-legal")).toContainText("Texto pendiente de revisión de abogado.");
});

test("reports: list and download through /api/descargas/reportes", async ({ page }) => {
  await login(page, fx.a.email);
  await page.goto("/reportes");
  const row = page.locator(`[data-testid="report-row"][data-report-id="${fx.aReportId}"]`);
  await expect(row).toBeVisible();
  const href = await row.getByTestId("report-download").getAttribute("href");
  expect(href).toBe(`/api/descargas/reportes/${fx.aReportId}`);
  const pdf = await page.request.get(href ?? "");
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
});

test("the tokenized link: the page records nothing, its PDF download records one 'sistema' row", async ({ browser }) => {
  const ctx = await browser.newContext(); // no session
  const page = await ctx.newPage();
  const sistemaRows = async () => (await accessLog(api, fx.a)).filter((r) => r.actor.kind === "sistema" && r.resource === "reporte");
  const before = (await sistemaRows()).length;

  await page.goto(fx.aReportUrl);
  await expect(page.getByRole("heading", { name: "Tu reporte mensual" })).toBeVisible();
  await page.waitForTimeout(2_000);
  expect((await sistemaRows()).length, "the HTML page adds no bitácora row").toBe(before);

  const href = await page.getByTestId("public-report-download").getAttribute("href");
  expect(href).toMatch(new RegExp(`^/r/${fx.aReportId}/pdf\\?token=[0-9a-f]{48}$`));
  const pdf = await page.request.get(href ?? "");
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  // one row per link download (the recorder throttles repeats within 10 minutes, so a rerun may reuse the last one)
  await expect
    .poll(async () => (await sistemaRows()).filter((r) => Date.now() - new Date(r.at).getTime() < 11 * 60_000).length, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(1);
  const after = (await sistemaRows()).length;
  expect(after - before).toBeLessThanOrEqual(1);

  // a wrong token → the invalid-link message (no session, no download)
  await page.goto(`/r/${fx.aReportId}/pdf?token=${"0".repeat(48)}`);
  await expect(page.getByText("Este enlace no es válido o ya venció.")).toBeVisible();
  await ctx.close();
});
