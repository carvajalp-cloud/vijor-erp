import { randomUUID } from "node:crypto";

import { type APIRequestContext, type Page, expect } from "@playwright/test";

/**
 * Shared fixtures of the portal e2e (CONTRACT §16.3). The dev services run with AUTH_DISABLED=true, so the API calls
 * below act as the dev admin (no header) or as a portal customer (`x-vijor-dev-user`, D5). Every company starts with
 * "TEST E2E", a prefix held in reportes and facturacion first (§19 M2), so no sweep reports or bills it in real time.
 * Idempotent: the clientes fixture is keyed by company, the reports by account+month; reruns reuse everything.
 */
export const CLIENTES = process.env["CLIENTES_URL"] ?? "http://localhost:3012";
export const MESA = process.env["MESA_URL"] ?? "http://localhost:3013";
export const FACTURACION = process.env["FACTURACION_URL"] ?? "http://localhost:3016";
export const REPORTES = process.env["REPORTES_URL"] ?? "http://localhost:3019";
export const PASSWORD = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
export const ADMIN_USER = process.env["E2E_ADMIN_USER"] ?? "admin@vijor.test";
export const PREFIX = "TEST E2E";

export interface Customer {
  accountId: string;
  keycloakUserId: string;
  email: string;
  company: string;
  domain: string | null;
}

export interface Fixtures {
  a: Customer;
  b: Customer;
  bTicketId: string;
  aReportId: string;
  bReportId: string;
  aReportUrl: string;
}

const A_COMPANY = "TEST E2E Portal Ferretería";
const B_COMPANY = "TEST E2E Portal Clínica";
const A_EMAIL = "e2e-portal-a@vijor.test";
const B_EMAIL = "e2e-portal-b@vijor.test";

/** `x-vijor-dev-user` of a portal customer (same shape as the portal and the demo send). */
export function asCustomer(c: Customer): Record<string, string> {
  const user = { sub: c.keycloakUserId, name: `Contacto ${c.company}`.slice(0, 120), email: c.email, roles: ["cliente"], accountId: c.accountId, clientId: "portal" };
  return { "x-vijor-dev-user": Buffer.from(JSON.stringify(user), "utf8").toString("base64url") };
}

async function ok<T>(res: Awaited<ReturnType<APIRequestContext["get"]>>, what: string): Promise<T> {
  expect(res.ok(), `${what} answered ${res.status()}: ${(await res.text()).slice(0, 300)}`).toBe(true);
  return (await res.json()) as T;
}

/** Day 1 of the current Panamá month at 08:00 PA (13:00 UTC): due for the previous month (D18). */
export function dayOneAt8(now = new Date()): string {
  const pa = new Date(now.getTime() - 5 * 3600_000);
  const y = pa.getUTCFullYear();
  const m = pa.getUTCMonth() + 1;
  return `${y}-${String(m).padStart(2, "0")}-01T13:00:00.000Z`;
}

/** "YYYY-MM" of the previous Panamá month. */
export function previousPeriod(now = new Date()): string {
  const pa = new Date(now.getTime() - 5 * 3600_000);
  const d = new Date(Date.UTC(pa.getUTCFullYear(), pa.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * clientes answers 409 `usuario_en_otra_cuenta` / `conflicto_fixture` when the fixture's Keycloak user is still bound to
 * an earlier account of the same company that another suite's `TEST ` cleanup deleted (clientes never moves a user
 * between accounts, §19 B4). The fixture then moves to the next deterministic generation ("… 2", `…-g2@`), so reruns
 * keep reusing the first generation that works and no spec weakens its assertions.
 * Since clientes round 3 the fixture endpoint re-binds a Keycloak user whose account no longer exists (orphaned), so
 * generation 1 normally succeeds; the fallback is only needed for a user still bound to a live account and stays as a
 * safety net.
 */
const FIXTURE_GENERATIONS = 6;
const STALE_CODES = new Set(["usuario_en_otra_cuenta", "conflicto_fixture"]);

function generation(company: string, email: string, n: number): { company: string; email: string } {
  if (n === 1) return { company, email };
  const [local, domain] = email.split("@");
  return { company: `${company} ${n}`, email: `${local}-g${n}@${domain}` };
}

async function customer(api: APIRequestContext, baseCompany: string, baseEmail: string, m365: boolean): Promise<Customer> {
  for (let n = 1; n <= FIXTURE_GENERATIONS; n += 1) {
    const { company, email } = generation(baseCompany, baseEmail, n);
    const res = await api.post(`${CLIENTES}/api/v1/dev/fixtures/portal`, { data: { company, email, password: PASSWORD, m365 } });
    if (res.status() === 409 && n < FIXTURE_GENERATIONS) {
      const body = (await res.json().catch(() => null)) as { errors?: { code?: string }[] } | null;
      if (STALE_CODES.has(body?.errors?.[0]?.code ?? "")) continue;
    }
    const r = await ok<{ accountId: string; keycloakUserId: string; email: string; m365: { domain: string } | null }>(res, `clientes fixture ${company}`);
    return { accountId: r.accountId, keycloakUserId: r.keycloakUserId, email: r.email, company, domain: r.m365?.domain ?? null };
  }
  throw new Error(`clientes fixture ${baseCompany}: no usable generation`);
}

/** The account's generated report for the previous month: waits for reportes' read models, runs day 1, reads the list. */
async function report(api: APIRequestContext, c: Customer): Promise<string> {
  const period = previousPeriod();
  await expect
    .poll(async () => (await api.get(`${REPORTES}/api/v1/dev/reports/preview?accountId=${c.accountId}&period=${period}`)).status(), { timeout: 60_000, message: `reportes read models of ${c.company}` })
    .toBe(200);
  await ok(await api.post(`${REPORTES}/api/v1/dev/reports/run`, { data: { at: dayOneAt8(), accountId: c.accountId } }), `reportes run ${c.company}`);
  // assert on the list (a sweep may already have generated it; §16.3)
  let id = "";
  await expect
    .poll(
      async () => {
        const list = (await (await api.get(`${REPORTES}/api/v1/portal/reports`, { headers: asCustomer(c) })).json()) as { id: string; period: string }[];
        id = Array.isArray(list) ? (list.find((r) => r.period === period)?.id ?? "") : "";
        return id;
      },
      { timeout: 90_000, message: `generated report of ${c.company}` },
    )
    .not.toBe("");
  return id;
}

/** The tokenized link of a report, from reportes' outbox (`reportes.reporte_mensual.generado.link.url`). */
async function reportLink(api: APIRequestContext, reportId: string): Promise<string> {
  const rows = await ok<{ payload: { reportId?: string; link?: { url: string } } }[]>(
    await api.get(`${REPORTES}/api/v1/dev/outbox?subject=reportes.reporte_mensual.generado.v1&limit=200`),
    "reportes outbox",
  );
  const url = rows.find((r) => r.payload.reportId === reportId)?.payload.link?.url;
  expect(url, "generated event with the download link").toBeTruthy();
  const u = new URL(url ?? "");
  return `${u.pathname}${u.search}`;
}

let cached: Promise<Fixtures> | null = null;

export function fixtures(api: APIRequestContext): Promise<Fixtures> {
  cached ??= build(api);
  return cached;
}

async function build(api: APIRequestContext): Promise<Fixtures> {
  // holds first (§19 M2): nothing with the prefix is reported or billed by the interval sweeps
  await ok(await api.post(`${REPORTES}/api/v1/dev/reports/hold`, { data: { prefix: PREFIX } }), "reportes hold");
  await ok(await api.post(`${FACTURACION}/api/v1/dev/billing/hold`, { data: { on: true, companyPrefix: PREFIX } }), "facturacion hold");
  const a = await customer(api, A_COMPANY, A_EMAIL, true);
  const b = await customer(api, B_COMPANY, B_EMAIL, false);
  // one invoice of A (only the first run creates it)
  await expect
    .poll(async () => (await api.get(`${FACTURACION}/api/v1/portal/invoices`, { headers: asCustomer(a) })).status(), { timeout: 60_000, message: "facturacion knows A" })
    .toBe(200);
  const inv = (await (await api.get(`${FACTURACION}/api/v1/portal/invoices`, { headers: asCustomer(a) })).json()) as { invoices: unknown[] };
  if (inv.invoices.length === 0) await ok(await api.post(`${FACTURACION}/api/v1/dev/fixtures/billing`, { data: { company: a.company, accountId: a.accountId } }), "billing fixture A");
  // a staff ticket of B
  await expect.poll(async () => (await api.get(`${MESA}/api/v1/portal/tickets`, { headers: asCustomer(b) })).status(), { timeout: 60_000, message: "mesa knows B" }).toBe(200);
  const tk = await ok<{ id: string }>(await api.post(`${MESA}/api/v1/tickets`, { data: { accountId: b.accountId, subject: `${PREFIX} ticket de la clínica ${randomUUID().slice(0, 8)}` } }), "mesa ticket B");
  const aReportId = await report(api, a);
  const bReportId = await report(api, b);
  const aReportUrl = await reportLink(api, aReportId);
  return { a, b, bTicketId: tk.id, aReportId, bReportId, aReportUrl };
}

/** Keycloak sign-in through the portal's login page; lands on the portal (or /sin-acceso for staff). */
export async function login(page: Page, user: string, password = PASSWORD, landing: RegExp = /localhost:3102\/?(\?.*)?$/): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(user);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await page.waitForURL(landing);
}

/** Access-log rows of a customer (reportes, as that customer). */
export async function accessLog(api: APIRequestContext, c: Customer, quien: "todos" | "vijor" | "equipo" = "todos"): Promise<{ id: string; at: string; source: string; actor: { kind: string }; resource: string; resourceLabel: string | null; detail: Record<string, unknown> }[]> {
  const res = await api.get(`${REPORTES}/api/v1/portal/access-log?quien=${quien}&limit=100`, { headers: asCustomer(c) });
  return ((await ok<{ items: never[] }>(res, "access log")).items);
}

