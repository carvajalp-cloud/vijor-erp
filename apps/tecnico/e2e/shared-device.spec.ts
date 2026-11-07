import { randomUUID } from "node:crypto";

import { type Page, expect, test } from "@playwright/test";

/**
 * Shared device (CONTRACT §10.4 rules 1 and 7): the device still holds another technician's cached data and one of
 * that technician's queued changes when someone signs in. That change is never sent with the new session: the start-up
 * sync asks mesa who is signed in first, the cache is replaced, and the change stays queued, shown in /pendientes as
 * "de otro usuario" (discard only). On the dev server every session resolves to the default technician (mesa runs
 * AUTH_DISABLED=true, decision 24), so the previous technician is planted directly in IndexedDB.
 */
const MESA = process.env["MESA_URL"] ?? "http://localhost:3013";
const CLIENTES = process.env["CLIENTES_URL"] ?? "http://localhost:3012";
const NOTIF = process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015";
const USER = process.env["E2E_USER"] ?? "tecnico@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const ADDRESS = "TEST E2E cambio de técnico, Calle 50";
const NOTE = "TEST E2E nota de otro técnico";

interface Planted {
  ticketId: string;
  itemId: string;
  previousTechnicianId: string;
  at: string;
  note: string;
}

interface LocalView {
  technicianId: string | null;
  item: { state: string; attempts: number } | null;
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

/** In the page: another technician's cached `me` and one queued ticket note of theirs (the app's own IndexedDB). */
async function plant(p: Planted): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("vijor-tecnico", 1);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("IndexedDB"));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["cache", "outbox"], "readwrite");
    const technician = { id: p.previousTechnicianId, name: "TEST otro técnico", email: "otro@vijor.test" };
    tx.objectStore("cache").put({ key: "me", value: { technician, roles: ["tecnico"] }, updatedAt: p.at });
    tx.objectStore("outbox").put({
      id: p.itemId,
      seq: 1_000_000,
      op: "ticket_note",
      scope: `ticket:${p.ticketId}`,
      path: `/api/sync/tickets/${p.ticketId}/notes`,
      method: "POST",
      body: { clientEventId: p.itemId, at: p.at, body: p.note },
      technicianId: p.previousTechnicianId,
      createdAt: p.at,
      attempts: 0,
      state: "pending",
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB"));
  });
  db.close();
}

/** In the page: the cached technician and the planted queue item (null once it left the queue). */
async function inspect(itemId: string): Promise<LocalView> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("vijor-tecnico", 1);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("IndexedDB"));
  });
  const read = (store: string, key: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const get = db.transaction([store], "readonly").objectStore(store).get(key);
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error ?? new Error("IndexedDB"));
    });
  const me = (await read("cache", "me")) as { value?: { technician?: { id?: string } | null } } | undefined;
  const item = (await read("outbox", itemId)) as { state: string; attempts: number } | undefined;
  db.close();
  return { technicianId: me?.value?.technician?.id ?? null, item: item ? { state: item.state, attempts: item.attempts } : null };
}

/** In the page: removes the planted item if it is still queued (cleanup). */
async function unplant(itemId: string): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("vijor-tecnico", 1);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("IndexedDB"));
  });
  await new Promise<void>((resolve) => {
    const tx = db.transaction(["outbox"], "readwrite");
    tx.objectStore("outbox").delete(itemId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

test("a previous technician's queued change is never sent with the new session", async ({ page, playwright }) => {
  const api = await playwright.request.newContext();
  // N30: the run's synthetic data must never reach a real WhatsApp or mailbox
  const modes = (await (await api.get(`${NOTIF}/api/v1/status`)).json()) as { whatsappMode?: string; emailMode?: string };
  expect(modes.whatsappMode, "notificaciones must run WHATSAPP_MODE=simulated").toBe("simulated");
  expect(modes.emailMode, "notificaciones must run EMAIL_MODE=simulated").toBe("simulated");
  const accounts = (await (await api.get(`${CLIENTES}/api/v1/accounts?status=activo`)).json()) as { id: string }[];
  const accountId = accounts[0]?.id;
  if (!accountId) throw new Error("clientes has no active account to visit");
  const seed = await api.post(`${MESA}/api/v1/dev/visits/seed`, { data: { technicianEmail: USER, accountId, address: ADDRESS } });
  expect(seed.status(), await seed.text()).toBe(201);
  const { visitId, ticketId } = (await seed.json()) as { visitId: string; ticketId: string };
  const planted: Planted = { ticketId, itemId: randomUUID(), previousTechnicianId: randomUUID(), at: new Date().toISOString(), note: NOTE };

  try {
    // the signed-in technician's bootstrap is cached
    await login(page);
    await expect(page.getByTestId(`visit-${visitId}`)).toBeVisible({ timeout: 30_000 });
    const current = (await page.evaluate(inspect, planted.itemId)).technicianId;
    expect(current).toBeTruthy();

    // the device "still belongs" to another technician who left a change queued; the app starts again
    await page.evaluate(plant, planted);
    await page.reload();
    await expect.poll(async () => (await page.evaluate(inspect, planted.itemId)).technicianId, { timeout: 20_000 }).toBe(current);
    // give any replay round of the start-up sync time to run
    await page.waitForTimeout(3_000);
    const ticket = (await (await api.get(`${MESA}/api/v1/tickets/${ticketId}`)).json()) as { events: { body: string | null }[] };
    expect(
      ticket.events.some((e) => e.body === NOTE),
      "the previous technician's note reached mesa with the new session",
    ).toBe(false);
    expect((await page.evaluate(inspect, planted.itemId)).item).toEqual({ state: "pending", attempts: 0 });

    // /pendientes: another user's change, discard only
    await page.goto("/pendientes");
    const row = page.getByTestId(`pending-${planted.itemId}`);
    await expect(row).toBeVisible();
    await expect(row).toContainText("de otro usuario");
    await expect(row.getByRole("button", { name: "Reintentar" })).toHaveCount(0);
    page.once("dialog", (dialog) => void dialog.accept());
    await row.getByRole("button", { name: "Descartar" }).click();
    await expect(row).toHaveCount(0);
    expect((await page.evaluate(inspect, planted.itemId)).item).toBeNull();
  } finally {
    await page.evaluate(unplant, planted.itemId).catch(() => undefined);
    // frees the booked slot; the SLA-exempt `TEST E2E visita` ticket stays as prefixed test data
    await api.post(`${MESA}/api/v1/visits/${visitId}/cancel`, { data: { reason: "TEST E2E tecnico" } });
    await api.dispose();
  }
});
