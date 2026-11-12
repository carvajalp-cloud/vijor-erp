import { randomUUID } from "node:crypto";

import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

/**
 * Phase 3 — technician PWA (CONTRACT §10.7; REQ-18, REQ-12, N27). A visit seeded through mesa's dev endpoint, the
 * Keycloak login, an offline check-in that syncs when the signal returns, an equipment row registered from the visit
 * and the installability assertions. The services run with AUTH_DISABLED=true on the dev server, so the API calls
 * below need no token (mesa resolves the dev user to the default technician, decision 24).
 */
const MESA = process.env["MESA_URL"] ?? "http://localhost:3013";
const CLIENTES = process.env["CLIENTES_URL"] ?? "http://localhost:3012";
const NOTIF = process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015";
const USER = process.env["E2E_USER"] ?? "tecnico@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const ADDRESS = "TEST E2E Calle 50, San Francisco";

interface EquipmentRow {
  id: string;
  hostname: string;
  source: string;
}
interface OutboxRow {
  subject: string;
  payload: { equipment?: { equipmentId?: string; hostname?: string }[] };
}

test.describe.configure({ mode: "serial" });

let api: APIRequestContext;
let accountId = "";
let visitId = "";
let equipmentId = "";

/** State of the registered service worker ("none" before the registration). */
function workerState(page: Page): Promise<string> {
  return page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? "none");
}

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3103\/?$/);
}

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext();
  // N30: the run's synthetic numbers and addresses must never reach a real WhatsApp or mailbox
  const status = await api.get(`${NOTIF}/api/v1/status`);
  expect(status.ok(), `GET ${NOTIF}/api/v1/status answered ${status.status()}`).toBe(true);
  const modes = (await status.json()) as { whatsappMode?: string; emailMode?: string };
  expect(modes.whatsappMode, "notificaciones must run WHATSAPP_MODE=simulated").toBe("simulated");
  expect(modes.emailMode, "notificaciones must run EMAIL_MODE=simulated").toBe("simulated");

  const accounts = (await (await api.get(`${CLIENTES}/api/v1/accounts?status=activo`)).json()) as { id: string }[];
  const account = accounts[0];
  if (!account) throw new Error("clientes has no active account to visit");
  accountId = account.id;

  const seed = await api.post(`${MESA}/api/v1/dev/visits/seed`, {
    data: { technicianEmail: "tecnico@vijor.test", accountId, address: ADDRESS },
  });
  expect(seed.status(), await seed.text()).toBe(201);
  visitId = ((await seed.json()) as { visitId: string; ticketId: string }).visitId;
});

test.afterAll(async () => {
  if (visitId) {
    // frees the future slot (N32); a visit the run never checked in is cancelled instead
    const out = await api.post(`${MESA}/api/v1/visits/${visitId}/checkout`, { data: { clientEventId: randomUUID(), at: new Date().toISOString() } });
    if (out.status() === 409 && (await out.text()).includes("checkin_required")) {
      await api.post(`${MESA}/api/v1/visits/${visitId}/cancel`, { data: { reason: "TEST E2E tecnico" } });
    }
  }
  if (equipmentId) await api.patch(`${MESA}/api/v1/equipment/${equipmentId}`, { data: { status: "retirado" } });
  await api.dispose();
});

test("login → visita → llegada sin señal → sincroniza → equipo → instalable", async ({ page, context }) => {
  // 2. Keycloak login (prompt=login: credentials every time)
  await login(page);

  // 3. the seeded visit from the bootstrap cache
  const card = page.getByTestId(`visit-${visitId}`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText(ADDRESS);
  await card.click();
  await page.waitForURL(/\/visita\?id=/);

  // 4. check-in without signal: queued in IndexedDB, the badge says offline with one change
  const badge = page.getByTestId("sync-badge");
  const checkin = page.getByTestId("checkin");
  await expect(checkin).toBeEnabled();
  await context.setOffline(true);
  await checkin.click();
  await expect(badge).toHaveAttribute("data-state", "offline");
  await expect(badge).toContainText("1 cambio pendiente");

  // 5. the signal returns: the queue replays
  await context.setOffline(false);
  await expect(badge).toHaveAttribute("data-state", "synced", { timeout: 20_000 });

  // 6. mesa has the check-in
  let visit: { status?: string; checkinAt?: string | null } = {};
  await expect
    .poll(
      async () => {
        visit = (await (await api.get(`${MESA}/api/v1/visits/${visitId}`)).json()) as typeof visit;
        return visit.status;
      },
      { timeout: 15_000 },
    )
    .toBe("en_sitio");
  expect(visit.checkinAt).toBeTruthy();

  // 7. equipment registered on the visit (REQ-12): source manual in mesa, event in the outbox
  const hostname = `TEST E2E router ${Date.now().toString(36)}`;
  const form = page.getByTestId("equipment-form");
  // the @vijor/ui Select renders up to 12 options as a radiogroup of buttons (sr-only radios), not a <select>
  const routerRadio = form.getByLabel("Tipo").locator('input[type="radio"][value="router"]');
  await routerRadio.check({ force: true });
  await expect(routerRadio).toBeChecked();
  await form.getByLabel("Nombre").fill(hostname);
  await form.getByRole("button", { name: "Agregar equipo" }).click();
  await expect
    .poll(
      async () => {
        const rows = (await (await api.get(`${MESA}/api/v1/accounts/${accountId}/equipment`)).json()) as EquipmentRow[];
        const row = rows.find((r) => r.hostname === hostname);
        if (row) equipmentId = row.id;
        return row?.source ?? null;
      },
      { timeout: 20_000 },
    )
    .toBe("manual");
  await expect(badge).toHaveAttribute("data-state", "synced", { timeout: 20_000 });
  const outbox = (await (await api.get(`${MESA}/api/v1/dev/outbox?subject=mesa.equipo.inventariado.v1&limit=50`)).json()) as OutboxRow[];
  expect(outbox.some((r) => r.payload.equipment?.some((e) => e.equipmentId === equipmentId || e.hostname === hostname))).toBe(true);

  // 8. installability (N27): manifest fields, PNG icons, a controlling service worker, the cached shell offline
  const manifest = (await (await page.request.get("/manifest.webmanifest")).json()) as Record<string, unknown>;
  expect(manifest).toMatchObject({
    name: "Vijor Técnico",
    short_name: "Técnico",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#2E5BFF",
    lang: "es-PA",
  });
  expect(manifest["icons"]).toEqual([
    { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
  ]);
  for (const size of [192, 512]) {
    const icon = await page.request.get(`/icons/${size}`);
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toContain("image/png");
  }
  await expect.poll(() => workerState(page), { timeout: 15_000 }).toBe("activated");
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.ready.then(() => !!navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Navegación principal" })).toBeVisible();
  await context.setOffline(false);

  // CDP installability errors are recorded, not asserted (headless Chromium reports some by design)
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  const errors = installabilityErrors.filter((e) => e.errorId !== "in-incognito").map((e) => e.errorId);
  test.info().annotations.push({ type: "installability", description: errors.length ? errors.join(", ") : "none" });
});
