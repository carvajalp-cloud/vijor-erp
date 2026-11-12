import { type Locator, type Page, expect, test } from "@playwright/test";

import {
  type ControlsView,
  LOCK_NETOPS_BILLING,
  LOCK_NETOPS_CONTROL,
  LOCK_NETOPS_SIMULATED,
  LOCK_NETOPS_SITES,
  LOCK_NETOPS_STALE,
  LOCK_REPORTE,
  NETOPS_CONTROL_LABEL,
  NETOPS_FLAG_CONTROLS,
  NETOPS_UNAVAILABLE,
  type ReportLockStatuses,
  netopsLock,
  reportLock,
} from "../src/lib/flags";

/**
 * Phase 8 (CONTRACT §6.12, §9.1, §16 apps/erp): the netopsLock table (T-NL, 9 rows), reportLock with Vijor NetOps's
 * technical report, and /integraciones with the dev simulator: a NetOps "ticket.requested" becomes a help-desk ticket
 * (channel monitor, "Origen: Vijor NetOps"). The same lock rows also run as vitest unit tests (src/lib/flags.test.ts).
 */
const USER = process.env["E2E_ADMIN_USER"] ?? "admin@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const CLIENTES = process.env["CLIENTES_URL"] ?? "http://localhost:3012";
const MESA = process.env["MESA_URL"] ?? "http://localhost:3013";
const INTEGRACIONES = process.env["INTEGRACIONES_URL"] ?? "http://localhost:3014";
const FIXTURE_COMPANY = "TEST E2E ERP Portal";

const ALL_KEYS = Object.keys(NETOPS_CONTROL_LABEL);
function view(x: Partial<ControlsView> = {}, active: readonly string[] = ALL_KEYS, real = true): ControlsView {
  return {
    mode: "real",
    envName: "prod",
    source: "webhook",
    reportedAt: new Date().toISOString(),
    stale: false,
    controls: active.map((key) => ({ key, label: NETOPS_CONTROL_LABEL[key] ?? key, active: true, real })),
    unmonitoredInternetSites: 0,
    ...x,
  };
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

/**
 * The UI Select renders big radio buttons up to SELECT_BUTTONS_MAX options and a native <select> above that (the
 * account list grows with every e2e fixture), so pick the option whichever way it is drawn.
 */
async function choose(field: Locator, opt: { value: string } | { label: string }): Promise<void> {
  if ((await field.evaluate((el) => el.tagName)) === "SELECT") {
    await field.selectOption(opt);
    return;
  }
  const radio =
    "value" in opt
      ? field.locator(`input[type="radio"][value="${opt.value}"]`)
      : field.getByRole("radio", { name: opt.label, exact: true });
  await radio.check({ force: true });
}

test("netopsLock: the nine T-NL rows", () => {
  const billing = { countedUsersBilling: true };
  // 1 · not a NetOps flag
  expect(netopsLock("reporte_mensual", null, null)).toBeNull();
  // 2 · /controls failing
  expect(netopsLock("respaldo_nube", null, billing)).toBe(NETOPS_UNAVAILABLE);
  // 3 · simulated outside dev/test
  expect(netopsLock("respaldo_nube", view({ mode: "simulated" }), billing)).toBe(LOCK_NETOPS_SIMULATED);
  // 4 · stale
  expect(netopsLock("respaldo_nube", view({ stale: true }), billing)).toBe(LOCK_NETOPS_STALE);
  // 5 · missing / not real control (labels joined)
  expect(netopsLock("respaldo_probado_mensual", view({}, ["backup.cloud"]), billing)).toBe(`${LOCK_NETOPS_CONTROL}: Prueba mensual de restauración`);
  expect(netopsLock("confidencialidad_bitacora", view({}, ALL_KEYS, false), billing)).toBe(`${LOCK_NETOPS_CONTROL}: Bitácora de accesos remotos`);
  // 6 · Conecta sites without NetOps monitoring
  expect(netopsLock("internet_lo_resolvemos", view({ unmonitoredInternetSites: 1 }), billing)).toBe(LOCK_NETOPS_SITES);
  // 7 · counted-users billing off
  expect(netopsLock("usuario_adicional_automatico", view(), { countedUsersBilling: false })).toBe(LOCK_NETOPS_BILLING);
  // 8 · dev with the simulator's controls active (not real)
  const dev = view({ envName: "dev", mode: "simulated", source: "simulador" }, ALL_KEYS, false);
  for (const f of Object.keys(NETOPS_FLAG_CONTROLS)) expect(netopsLock(f, dev, billing)).toBeNull();
  // 9 · production, real, fresh, all real
  for (const f of Object.keys(NETOPS_FLAG_CONTROLS)) expect(netopsLock(f, view(), billing)).toBeNull();
});

test("reportLock: the technical part of the monthly report needs Vijor NetOps's real report", () => {
  const s = (netops: ControlsView | null, envName = "prod"): ReportLockStatuses => ({
    reportes: { envName, reportsEnabled: true, storageOk: true, gotenbergOk: true },
    notificaciones: { whatsappMode: "real", emailMode: "real" },
    netops,
  });
  expect(LOCK_REPORTE).toBe("Requiere WhatsApp, correo e informe técnico de Vijor NetOps reales");
  expect(reportLock("reporte_mensual", s(view()))).toBeNull();
  expect(reportLock("reporte_mensual", s(view({ mode: "simulated" })))).toBe(LOCK_REPORTE);
  expect(reportLock("reporte_mensual", s(view({ stale: true })))).toBe(LOCK_REPORTE);
  expect(reportLock("reporte_mensual", s(view({}, ALL_KEYS.filter((k) => k !== "report.technical_monthly"))))).toBe(LOCK_REPORTE);
  expect(reportLock("reporte_mensual", s(view({}, ALL_KEYS, false)))).toBe(LOCK_REPORTE);
  // dev/test unlocks (demo:phase5 proves the day-1 send there)
  expect(reportLock("reporte_mensual", s(view({ mode: "simulated", stale: true }, [], false), "dev"))).toBeNull();
});

test("/integraciones: estado simulado, controles y un aviso técnico de prueba que llega a la mesa de ayuda", async ({ page }) => {
  test.setTimeout(240_000);
  // preconditions (dev services run with AUTH_DISABLED=true): integraciones simulated with its dev tools
  const st = await fetch(`${INTEGRACIONES}/api/v1/status`, { signal: AbortSignal.timeout(15_000) });
  expect(st.ok, `GET ${INTEGRACIONES}/api/v1/status → ${st.status}`).toBeTruthy();
  const status = (await st.json()) as { mode: string; devTools: boolean };
  expect(status.mode).toBe("simulated");
  expect(status.devTools).toBe(true);
  // an active account integraciones and mesa know (idempotent by company; the same fixture as portal-admin.spec.ts)
  const fx = await fetch(`${CLIENTES}/api/v1/dev/fixtures/portal`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ company: FIXTURE_COMPANY, email: "e2e-erp-portal@vijor.test", password: PASS, m365: true }),
    signal: AbortSignal.timeout(60_000),
  });
  expect([200, 201], `clientes /dev/fixtures/portal → ${fx.status}`).toContain(fx.status);

  await login(page);
  await page.goto("/integraciones");
  await expect(page.getByRole("heading", { name: "Integraciones", exact: true })).toBeVisible();
  await expect(page.getByTestId("banner-simulated")).toContainText("Modo simulado: nada sale hacia Vijor NetOps.");
  await expect(page.getByTestId("integraciones-status")).toContainText("Simulado");
  // the nine controls of the promises are always listed (reported or not)
  for (const label of Object.values(NETOPS_CONTROL_LABEL)) await expect(page.getByTestId("controls-table")).toContainText(label);

  // dev simulator: a critical device alert for the fixture account
  const title = `E2E NetOps ${Date.now().toString(36)}`;
  const block = page.getByTestId("sim-ticket");
  await choose(block.getByLabel("Cliente", { exact: true }), { label: FIXTURE_COMPANY });
  await choose(block.getByLabel("Tipo de aviso", { exact: true }), { value: "device_alert" });
  await choose(block.getByLabel("Severidad", { exact: true }), { value: "critical" });
  await block.getByLabel("Título").fill(title);
  await block.getByRole("button", { name: "Enviar aviso" }).click();
  await expect(block).toContainText("Aviso técnico enviado", { timeout: 30_000 });
  const ref = /referencia (\S+)/.exec((await block.textContent()) ?? "")?.[1] ?? "";
  expect(ref, "the simulator answers the NetOps id").not.toBe("");

  // mesa opens the ticket (channel monitor, external_ref netops:<id>); a pending delivery is retried by the sweep (60 s)
  let ticketId = "";
  await expect
    .poll(
      async () => {
        const r = await fetch(`${MESA}/api/v1/tickets?channel=monitor&limit=50`, { signal: AbortSignal.timeout(15_000) });
        if (!r.ok) return "";
        const rows = (await r.json()) as { id: string; externalRef: string | null }[];
        ticketId = rows.find((t) => t.externalRef === `netops:${ref}`)?.id ?? "";
        return ticketId;
      },
      { timeout: 150_000, intervals: [3_000] },
    )
    .not.toBe("");

  await page.goto(`/tickets/${ticketId}`);
  const origin = page.getByTestId("ticket-netops");
  await expect(origin).toContainText("Origen: Vijor NetOps");
  await expect(origin).toContainText("Alerta de equipo");
  await expect(origin).toContainText(ref);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title);

  // the delivery is listed on /integraciones
  await page.goto("/integraciones");
  await expect(page.getByTestId("deliveries-table")).toContainText("ticket.requested");
});
