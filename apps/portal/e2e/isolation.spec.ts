import { randomUUID } from "node:crypto";

import { type APIRequestContext, expect, test } from "@playwright/test";

import { ADMIN_USER, type Fixtures, fixtures, login } from "./fixtures";

/**
 * Account isolation through the UI and the route handlers (CONTRACT D3, §16.3): signed in as A, every id of B is a
 * not-found page (pages) or a 404 JSON (route handlers); a staff user lands on /sin-acceso. Caddy's portal block cannot
 * run in dev (no edge profile): the gate greps it for `api_route` instead.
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

test("A opening B's ticket sees the not-found page", async ({ page }) => {
  await login(page, fx.a.email);
  await page.goto(`/tickets/${fx.bTicketId}`);
  await expect(page.getByTestId("not-found")).toContainText("No encontramos lo que buscas.");
  await page.goto(`/tickets/${randomUUID()}`);
  await expect(page.getByTestId("not-found")).toBeVisible();
  await page.goto("/tickets?estado=todos");
  await expect(page.getByText(fx.b.company)).toHaveCount(0);
});

test("A's route handlers answer 404 for B's ids", async ({ page }) => {
  await login(page, fx.a.email);
  const report = await page.request.get(`/api/descargas/reportes/${fx.bReportId}`);
  expect(report.status()).toBe(404);
  expect(((await report.json()) as { errors: { code: string }[] }).errors[0]?.code).toBe("no_encontrado");
  expect((await page.request.get(`/api/facturas/${randomUUID()}/pdf`)).status()).toBe(404);
  expect((await page.request.get(`/api/notas-credito/${randomUUID()}/pdf`)).status()).toBe(404);
  expect((await page.request.get("/api/descargas/reportes/no-es-un-id")).status()).toBe(404);
  const reply = await page.request.post(`/api/tickets/${fx.bTicketId}/mensajes`, { data: { clientRequestId: randomUUID(), body: "TEST E2E no debería llegar" } });
  expect(reply.status()).toBe(404);
  expect((await page.request.post(`/api/microsoft-365/usuarios/${randomUUID()}/baja`, { data: { clientRequestId: randomUUID() } })).status()).toBe(404);
  // the browser can never choose the account: unknown fields are refused
  const create = await page.request.post("/api/tickets", { data: { clientRequestId: randomUUID(), subject: "TEST E2E otra cuenta", accountId: fx.b.accountId } });
  expect(create.status()).toBe(400);
});

test("A's reports list has only A's reports, the bitácora none of B's rows", async ({ page }) => {
  await login(page, fx.a.email);
  await page.goto("/reportes");
  await expect(page.locator(`[data-report-id="${fx.aReportId}"]`)).toBeVisible();
  await expect(page.locator(`[data-report-id="${fx.bReportId}"]`)).toHaveCount(0);
  await page.goto("/bitacora");
  await expect(page.getByText(fx.b.company)).toHaveCount(0);
});

test("a staff user is sent to /sin-acceso", async ({ page }) => {
  await login(page, ADMIN_USER, undefined, /localhost:3102\/sin-acceso$/);
  await expect(page.getByTestId("no-access")).toContainText("Este portal es solo para clientes de Vijor Networks.");
  await page.goto("/facturas");
  await expect(page).toHaveURL(/\/sin-acceso$/);
  const api403 = await page.request.post("/api/tickets", { data: { clientRequestId: randomUUID(), subject: "TEST E2E staff" } });
  expect(api403.status()).toBe(403);
});
