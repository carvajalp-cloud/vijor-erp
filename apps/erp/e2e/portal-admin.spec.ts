import { type Page, expect, test } from "@playwright/test";

import {
  type ControlsView,
  LOCK_GRAPH,
  LOCK_GRAPH_MFA,
  LOCK_REPORTE,
  LOCK_REPORTE_OFF,
  MFA_FLAGS,
  NETOPS_CONTROL_LABEL,
  NETOPS_FLAG_CONTROLS,
  NETOPS_UNAVAILABLE,
  NO_CONTROL,
  NO_CONTROL_FLAGS,
  REPORTES_UNAVAILABLE,
  type GraphLockStatus,
  type ReportLockStatuses,
  graphLock,
  mfaLock,
  netopsLock,
  reportLock,
} from "../src/lib/flags";

/**
 * Phase 5 (CONTRACT §12.2, §0.4, §19 M2, M7): the graphLock (4 rows) and reportLock (5 rows) tables as pure assertions
 * (Phase 8: reportLock reads Vijor NetOps's technical report through integraciones `/controls`; the same tables also
 * run as vitest unit tests in `src/lib/flags.test.ts`), then the account tabs "Microsoft 365", "Reportes" and "Bitácora"
 * on the clientes portal fixture account and the catalogue locks. The fixture company starts with the held prefix
 * "TEST E2E" in reportes and facturacion (§19 M2), so no real-time sweep touches it; it is idempotent by company.
 */
const USER = process.env["E2E_ADMIN_USER"] ?? "admin@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const CLIENTES = process.env["CLIENTES_URL"] ?? "http://localhost:3012";
const FACT = process.env["FACTURACION_URL"] ?? "http://localhost:3016";
const REPORTES = process.env["REPORTES_URL"] ?? "http://localhost:3019";
const INTEGRACIONES = process.env["INTEGRACIONES_URL"] ?? "http://localhost:3014";

/** A NetOps controls report: real, fresh, every control of §3.5 active (override per row). */
function netops(x: Partial<ControlsView> = {}, real = true): ControlsView {
  return {
    mode: "real",
    envName: "prod",
    source: "webhook",
    reportedAt: new Date().toISOString(),
    stale: false,
    controls: Object.entries(NETOPS_CONTROL_LABEL).map(([key, label]) => ({ key, label, active: true, real })),
    unmonitoredInternetSites: 0,
    ...x,
  };
}

test.describe("graphLock (§12.2 table, 4 rows)", () => {
  const st = (x: Partial<GraphLockStatus> = {}): GraphLockStatus => ({ envName: "prod", graphMode: "real", portalMfa: true, ...x });

  test("1 · clientes /status failing locks with LOCK_GRAPH", () => {
    expect(graphLock("m365_administrado", null)).toBe(LOCK_GRAPH);
  });

  test("2 · graphMode not real locks in every environment (simulated, no_disponible)", () => {
    for (const envName of ["dev", "test", "staging", "prod"]) {
      expect(graphLock("m365_administrado", st({ envName, graphMode: "simulated" }))).toBe(LOCK_GRAPH);
      expect(graphLock("m365_administrado", st({ envName, graphMode: "no_disponible" }))).toBe(LOCK_GRAPH);
    }
  });

  test("3 · real Graph outside dev/test without portal MFA locks with LOCK_GRAPH_MFA", () => {
    expect(graphLock("m365_administrado", st({ envName: "staging", portalMfa: false }))).toBe(LOCK_GRAPH_MFA);
    expect(graphLock("m365_administrado", st({ envName: "prod", portalMfa: false }))).toBe(LOCK_GRAPH_MFA);
  });

  test("4 · real Graph in dev/test, or with portal MFA, unlocks; other flags are never locked by Graph", () => {
    expect(graphLock("m365_administrado", st({ envName: "dev", portalMfa: false }))).toBeNull();
    expect(graphLock("m365_administrado", st({ envName: "test", portalMfa: false }))).toBeNull();
    expect(graphLock("m365_administrado", st())).toBeNull();
    expect(graphLock("reporte_mensual", null)).toBeNull();
    expect(graphLock("mfa_cuentas", null)).toBeNull();
    // Phase 7 (CONTRACT §13.4, T-MFA1…6): mfaLock, the prerequisite lock of mfa_cuentas (no dev/test exemption); the
    // flag stays in NO_CONTROL_FLAGS, so the catalogue still shows NO_CONTROL first
    expect(MFA_FLAGS).toEqual(["mfa_cuentas"]);
    expect(mfaLock("mfa_cuentas", null)).toBe(LOCK_GRAPH);
    expect(mfaLock("mfa_cuentas", st({ envName: "dev", graphMode: "simulated", portalMfa: false }))).toBe(LOCK_GRAPH_MFA);
    expect(mfaLock("mfa_cuentas", st({ envName: "prod", graphMode: "simulated", portalMfa: true }))).toBe(LOCK_GRAPH);
    expect(mfaLock("mfa_cuentas", st({ envName: "prod", graphMode: "real", portalMfa: false }))).toBe(LOCK_GRAPH_MFA);
    expect(mfaLock("mfa_cuentas", st({ envName: "prod", graphMode: "real", portalMfa: true }))).toBeNull();
    for (const s of [null, st(), st({ envName: "dev", graphMode: "simulated", portalMfa: false })]) {
      expect(mfaLock("m365_administrado", s)).toBeNull();
    }
    expect(graphLock("m365_administrado", st())).toBeNull();
  });
});

test.describe("reportLock (§12.2 table, 5 rows; Phase 8: technical report from Vijor NetOps)", () => {
  const all = (x: Partial<{ envName: string; reportsEnabled: boolean; storageOk: boolean; gotenbergOk: boolean; whatsappMode: string; emailMode: string; mode: string }> = {}): ReportLockStatuses => ({
    reportes: { envName: x.envName ?? "prod", reportsEnabled: x.reportsEnabled ?? true, storageOk: x.storageOk ?? true, gotenbergOk: x.gotenbergOk ?? true },
    notificaciones: { whatsappMode: x.whatsappMode ?? "real", emailMode: x.emailMode ?? "real" },
    netops: netops({ mode: x.mode ?? "real" }),
  });

  test("1 · any status failing → Reportes no disponible", () => {
    expect(reportLock("reporte_mensual", { ...all(), reportes: null })).toBe(REPORTES_UNAVAILABLE);
    expect(reportLock("reporte_mensual", { ...all(), notificaciones: null })).toBe(REPORTES_UNAVAILABLE);
    expect(reportLock("reporte_mensual", { ...all(), netops: null })).toBe(REPORTES_UNAVAILABLE);
  });

  test("2 · dev/test (reportes envName) unlocks even with simulated channels and a simulated NetOps", () => {
    for (const envName of ["dev", "test"]) {
      expect(reportLock("reporte_mensual", all({ envName, whatsappMode: "simulated", emailMode: "simulated", mode: "simulated", reportsEnabled: false }))).toBeNull();
    }
  });

  test("3 · reports off or storage/Gotenberg down → LOCK_REPORTE_OFF", () => {
    expect(reportLock("reporte_mensual", all({ reportsEnabled: false }))).toBe(LOCK_REPORTE_OFF);
    expect(reportLock("reporte_mensual", all({ storageOk: false }))).toBe(LOCK_REPORTE_OFF);
    expect(reportLock("reporte_mensual", all({ gotenbergOk: false }))).toBe(LOCK_REPORTE_OFF);
  });

  test("4 · WhatsApp, e-mail and Vijor NetOps's technical report must all be real → LOCK_REPORTE", () => {
    expect(reportLock("reporte_mensual", all({ whatsappMode: "simulated" }))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", all({ emailMode: "simulated" }))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", all({ mode: "simulated" }))).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", { ...all(), netops: netops({}, false) })).toBe(LOCK_REPORTE);
    expect(reportLock("reporte_mensual", { ...all(), netops: netops({ stale: true }) })).toBe(LOCK_REPORTE);
  });

  test("5 · everything real and on → unlocked; other flags are never locked by reports", () => {
    expect(reportLock("reporte_mensual", all())).toBeNull();
    expect(reportLock("m365_administrado", { reportes: null, notificaciones: null, netops: null })).toBeNull();
    // §0.4: mfa_cuentas still has no control; Phase 8: confidencialidad_bitacora waits for NetOps's remote-access audit
    expect(NO_CONTROL_FLAGS).toEqual(["mfa_cuentas"]);
    expect(NETOPS_FLAG_CONTROLS["confidencialidad_bitacora"]).toEqual(["audit.remote_access"]);
  });
});

interface PortalFixture { accountId: string; email: string; m365: { tenantId: string; domain: string } | null }

async function post(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
}

/** Day 1 of the current Panamá month at 08:00 Panamá (13:00 UTC): the fixture's contract starts the month before. */
function day1ThisMonth(): string {
  const pa = new Date(Date.now() - 5 * 3_600_000);
  return new Date(Date.UTC(pa.getUTCFullYear(), pa.getUTCMonth(), 1, 13, 0, 0)).toISOString();
}

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
}

test.describe("pestañas Microsoft 365, Reportes y Bitácora", () => {
  let fx: PortalFixture;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    // §19 M2: hold the prefix in reportes and facturacion before the fixture account exists
    const hr = await post(`${REPORTES}/api/v1/dev/reports/hold`, { prefix: "TEST E2E" });
    if (!hr.ok) throw new Error(`reportes /dev/reports/hold answered ${hr.status}: ${await hr.text()}`);
    const hf = await post(`${FACT}/api/v1/dev/billing/hold`, { on: true, companyPrefix: "TEST E2E" });
    if (!hf.ok) throw new Error(`facturacion /dev/billing/hold answered ${hf.status}: ${await hf.text()}`);
    // the clientes portal fixture (idempotent by company) with a simulated Microsoft 365 directory
    const res = await post(`${CLIENTES}/api/v1/dev/fixtures/portal`, { company: "TEST E2E ERP Portal", email: "e2e-erp-portal@vijor.test", password: PASS, m365: true });
    if (res.status !== 200 && res.status !== 201) throw new Error(`clientes /dev/fixtures/portal answered ${res.status}: ${await res.text()}`);
    fx = (await res.json()) as PortalFixture;
    // reportes needs the account and its contract in its read models (events) before it can report the month
    const period = day1ThisMonth().slice(0, 7);
    const prev = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    await expect
      .poll(async () => (await fetch(`${REPORTES}/api/v1/dev/reports/preview?accountId=${fx.accountId}&period=${prev}`, { signal: AbortSignal.timeout(15_000) })).status, { timeout: 60_000, intervals: [2_000] })
      .toBe(200);
    // the previous month's report (idempotent per account+month: a second run generates nothing new)
    const run = await post(`${REPORTES}/api/v1/dev/reports/run`, { at: day1ThisMonth(), accountId: fx.accountId });
    if (!run.ok) throw new Error(`reportes /dev/reports/run answered ${run.status}: ${await run.text()}`);
  });

  test("Microsoft 365: modo de prueba, alta con contraseña una sola vez y baja", async ({ page }) => {
    test.setTimeout(120_000);
    page.on("dialog", (d) => void d.accept());
    await login(page);
    await page.goto(`/clientes/${fx.accountId}?tab=m365`);
    await expect(page.getByTestId("account-tabs").getByRole("link", { name: "Microsoft 365" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("m365-simulated")).toContainText("Microsoft 365 en modo de prueba");
    await expect(page.getByTestId("m365-link")).toContainText(fx.m365?.domain ?? "onmicrosoft.com");
    // the fixture's admin@ holds a directory role: protected, no "Dar de baja"
    const adminRow = page.getByTestId("m365-users").locator("tr", { hasText: "admin@" });
    await expect(adminRow).toContainText("Protegido");
    await expect(adminRow.getByRole("button", { name: "Dar de baja" })).toHaveCount(0);

    // staff alta: the temporary password is shown once
    const alias = `e2e${Date.now().toString(36)}`;
    const alta = page.getByTestId("m365-alta");
    await alta.getByLabel("Nombre").fill("Prueba");
    await alta.getByLabel("Apellido").fill("Erp");
    await alta.getByLabel("Usuario").fill(alias);
    await alta.getByRole("button", { name: "Dar de alta" }).click();
    await expect(alta).toContainText("Contraseña temporal de", { timeout: 40_000 });
    await expect(page.getByTestId("m365-history")).toContainText(`${alias}@`);
    await page.reload();
    await expect(page.getByTestId("m365-alta")).not.toContainText("Contraseña temporal");

    // staff baja of the same user (frees the simulated licence again)
    const row = page.getByTestId("m365-users").locator("tr", { hasText: `${alias}@` });
    await row.getByRole("button", { name: "Dar de baja" }).click();
    await expect(page.getByTestId("m365-users").locator("tr", { hasText: `${alias}@` })).toContainText("Bloqueado", { timeout: 50_000 });

    // the access log shows the staff alta (reportes consumes clientes.microsoft.usuario_cambiado)
    await expect(async () => {
      await page.goto(`/clientes/${fx.accountId}?tab=bitacora`);
      await expect(page.getByTestId("access-log-table")).toContainText(`dio de alta a ${alias}@`, { timeout: 2_000 });
    }).toPass({ timeout: 45_000 });
    await expect(page.getByTestId("access-log-table")).toContainText("(Vijor Networks)");
    // the "Quién" filter: the customer's own team has no staff rows
    await page.getByTestId("access-log-filters").getByLabel("Quién").locator('input[type="radio"][value="equipo"]').check({ force: true });
    await page.getByTestId("access-log-filters").getByRole("button", { name: "Filtrar" }).click();
    await page.waitForURL(/quien=equipo/);
    await expect(page.getByTestId("tab-bitacora")).not.toContainText("(Vijor Networks)");
  });

  test("Reportes: el reporte del mes anterior con entrega por canal y PDF", async ({ page }) => {
    await login(page);
    await page.goto(`/clientes/${fx.accountId}?tab=reportes`);
    const row = page.getByTestId("report-row").first();
    await expect(row).toContainText("Generado");
    await expect(row.getByTestId("report-whatsapp")).toHaveText(/Enviado|En camino|Sin destinatario|Falló/);
    const href = await row.getByRole("link", { name: "Descargar PDF" }).getAttribute("href");
    expect(href).toMatch(new RegExp(`^/clientes/${fx.accountId}/reportes/[0-9a-f-]{36}/pdf$`));
    const pdf = await page.request.get(href ?? "");
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  });

  test("Catálogo: candados de Microsoft 365, reporte mensual, bitácora y MFA", async ({ page }) => {
    await login(page);
    await page.goto("/catalogo");
    const m365 = page.getByTestId("flag-m365_administrado");
    await expect(m365).toContainText(LOCK_GRAPH);
    await expect(m365.getByRole("button", { name: "Encender" })).toBeDisabled();
    await expect(page.getByTestId("flag-mfa_cuentas")).toContainText(NO_CONTROL);
    // Phase 8: the bitácora promise follows netopsLock against integraciones /controls (dev: AUTH_DISABLED). Without a
    // fresh simulator report it is locked; after demo:phase8 step 10 (all controls active) dev unlocks it (T-NL row 8)
    const res = await fetch(`${INTEGRACIONES}/api/v1/controls`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const view = res?.ok ? ((await res.json()) as ControlsView) : null;
    const expected = netopsLock("confidencialidad_bitacora", view, null);
    const bitacora = page.getByTestId("flag-confidencialidad_bitacora");
    if (expected) {
      await expect(bitacora).toContainText(expected);
    } else {
      await expect(bitacora).not.toContainText(NETOPS_UNAVAILABLE);
      await expect(bitacora.getByRole("button", { name: /Encender|Apagar/ })).toBeEnabled();
    }
    // reporte_mensual is unlocked in dev (demo:phase5 proves the day-1 send): its button is enabled either way
    const report = page.getByTestId("flag-reporte_mensual");
    await expect(report).not.toContainText("Requiere");
    await expect(report.getByRole("button", { name: /Encender|Apagar/ })).toBeEnabled();
  });
});
