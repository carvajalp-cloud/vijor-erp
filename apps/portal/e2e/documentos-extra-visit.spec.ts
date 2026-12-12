import { type APIRequestContext, type APIResponse, expect, type Page, test } from "@playwright/test";

/**
 * A1 correction 4 (D10): an on-site visit beyond the plan's included visits is quoted automatically
 * (mesa → ventas → notificaciones) and done only if the customer accepts it in time.
 * Setup through the dev APIs (AUTH_DISABLED): a new customer signs Negocio, gets its account in clientes and
 * mesa, opens a TEST ticket, books the included visits and then the extra ones; the spec answers each quote on the site.
 * Needs ventas, clientes, mesa and notificaciones running their A1 builds (the chain), simulated notifications.
 */
const VENTAS = process.env["VENTAS_URL"] ?? "http://localhost:3011";
const CLIENTES = process.env["CLIENTES_URL"] ?? "http://localhost:3012";
const MESA = process.env["MESA_URL"] ?? "http://localhost:3013";
const NOTIF = process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015";

test.describe.configure({ mode: "serial", timeout: 240_000 });

async function ok<T>(res: APIResponse, what: string): Promise<T> {
  if (!res.ok()) throw new Error(`${what} → ${res.status()} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

async function waitFor<T>(fn: () => Promise<T | undefined>, tries = 45, everyMs = 1000): Promise<T | undefined> {
  for (let i = 0; i < tries; i++) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      // not there yet
    }
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return undefined;
}

interface Setup {
  ticketId: string;
  siteId: string | undefined;
  included: number;
  visits: string[];
}
const S: Partial<Setup> = {};

test.beforeAll(async ({ request }) => {
  const stamp = Date.now().toString(36);
  const phone = `6${String(Date.now()).slice(-7)}`;
  const company = `TEST E2E Visita ${stamp}, S.A.`;
  const email = `visita+${stamp}@e2e.test`;
  const lead = await ok<{ id: string }>(await request.post(`${VENTAS}/api/v1/leads/manual`, { data: { name: `TEST E2E ${stamp}`, company, phone, email, need: "soporte", users: 15 } }), "lead");
  const quote = await ok<{ id: string }>(await request.post(`${VENTAS}/api/v1/leads/${lead.id}/quotes`, { data: { supportPlanCode: "negocio", users: 15 } }), "quote");
  const sent = await ok<{ token: string }>(await request.post(`${VENTAS}/api/v1/quotes/${quote.id}/send`), "send");
  const accepted = await ok<{ contractId: string; contractToken: string }>(
    await request.post(`${VENTAS}/api/v1/quotes/${quote.id}/public/accept?token=${sent.token}`, {
      data: { company, ruc: `155${stamp}-1-2020`, dv: "45", legalRepresentative: "Ana Pérez", billingEmail: email, whatsapp: phone, sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }], consent: true, turnstileToken: "e2e" },
    }),
    "accept",
  );
  await ok(await request.post(`${VENTAS}/api/v1/contracts/${accepted.contractId}/public/otp?token=${accepted.contractToken}`, { data: { channel: "whatsapp" } }), "otp");
  const code = await waitFor(async () => {
    const rows = await ok<{ body: string; correlation?: { contractId?: string } | null }[]>(await request.get(`${NOTIF}/api/v1/messages?templateCode=firma_otp&limit=50`), "messages");
    const m = rows.find((r) => r.correlation?.contractId === accepted.contractId);
    return m ? /\b(\d{6})\b/.exec(m.body)?.[1] : undefined;
  });
  expect(code, "firma_otp message").toBeDefined();
  await ok(
    await request.post(`${VENTAS}/api/v1/contracts/${accepted.contractId}/public/sign?token=${accepted.contractToken}`, {
      data: { code, signerName: "Ana Pérez", signerIdType: "cedula", signerIdNumber: "8-123-4567", signerRole: "Gerente general", accepted: true, authorityDeclared: true, remoteAccessAuthorized: true },
      headers: { "user-agent": "E2E-A1-visita" },
    }),
    "sign",
  );
  const account = await waitFor(async () => (await ok<{ id: string; company: string }[]>(await request.get(`${CLIENTES}/api/v1/accounts`), "accounts")).find((a) => a.company === company));
  expect(account, "clientes account").toBeDefined();
  const detail = await ok<{ sites?: { id: string }[] }>(await request.get(`${CLIENTES}/api/v1/accounts/${account!.id}`), "account");
  // as demo:phase3 step 1: clientes republishes its accounts so mesa's read model has the contract right away
  await request.post(`${CLIENTES}/api/v1/admin/republish`).catch(() => undefined);
  const quota = await waitFor(async () => {
    const q = await ok<{ included: number; used: number }>(await request.get(`${MESA}/api/v1/accounts/${account!.id}/visit-quota`), "quota");
    return q.included >= 1 ? q : undefined;
  });
  expect(quota, "mesa knows the account and its included visits").toBeDefined();
  const ticket = await ok<{ id: string }>(await request.post(`${MESA}/api/v1/tickets`, { data: { accountId: account!.id, subject: "TEST E2E visita extra", channel: "manual" } }), "ticket");
  S.ticketId = ticket.id;
  S.siteId = detail.sites?.[0]?.id;
  S.included = quota!.included;
  S.visits = [];
  // the included visits of the month first (they are not quoted)
  for (let k = 0; k < S.included; k++) {
    const r = await ok<{ visit: { id: string }; billableExtra: boolean }>(await request.post(`${MESA}/api/v1/tickets/${S.ticketId}/visits`, { data: S.siteId ? { siteId: S.siteId } : { address: "Calle 50, San Francisco" } }), "included visit");
    S.visits.push(r.visit.id);
  }
});

test.afterAll(async ({ request }) => {
  for (const id of S.visits ?? []) await request.post(`${MESA}/api/v1/visits/${id}/cancel`, { data: { reason: "fin de la prueba e2e" } }).catch(() => undefined);
});

/** Books one more visit (billable extra) and waits for its automatic quote; returns the public link. */
async function extraQuote(request: APIRequestContext): Promise<{ id: string; token: string }> {
  const r = await ok<{ visit: { id: string }; billableExtra: boolean }>(
    await request.post(`${MESA}/api/v1/tickets/${S.ticketId}/visits`, { data: S.siteId ? { siteId: S.siteId } : { address: "Calle 50, San Francisco" } }),
    "extra visit",
  );
  S.visits!.push(r.visit.id);
  expect(r.billableExtra, "the visit beyond the plan is an extra visit").toBe(true);
  const listed = await waitFor(async () => {
    const res = await ok<unknown>(await request.get(`${VENTAS}/api/v1/quotes?kind=visita_extra&visitId=${r.visit.id}`), "quotes");
    const rows = (Array.isArray(res) ? res : ((res as { items?: unknown[] }).items ?? [])) as { id: string; status?: string }[];
    return rows.find((q) => q.status === undefined || q.status === "enviada");
  });
  expect(listed, "ventas quoted the extra visit").toBeDefined();
  const full = await ok<{ id: string; token: string }>(await request.get(`${VENTAS}/api/v1/quotes/${listed!.id}`), "quote");
  return { id: full.id, token: full.token };
}

/** Waits until the Turnstile widget (test site key) has handed over its token; a fixed delay is not enough on a fast page. */
async function turnstileReady(page: Page): Promise<void> {
  await expect(page.getByTestId("turnstile").locator('input[name="cf-turnstile-response"]')).toHaveValue(/.+/, { timeout: 15_000 });
}

test("the customer accepts an extra visit from its quote page", async ({ page, request }) => {
  const q = await extraQuote(request);
  await page.goto(`/cotizacion/${q.id}?token=${q.token}`);
  await expect(page.getByTestId("quote-total")).toContainText("$42.80");
  await expect(page.getByTestId("extra-visit-deadline")).toContainText("acéptala antes del");
  await expect(page.locator("body")).not.toContainText("Mensualidad");
  const form = page.getByTestId("extra-visit-answer");
  await form.getByLabel("Acepto la visita adicional y su costo.").check();
  await turnstileReady(page);
  await page.getByTestId("extra-visit-accept").click();
  await expect(page.getByTestId("extra-visit-accepted")).toBeVisible({ timeout: 30_000 });
});

test("the customer answers «No la necesito» to another extra visit", async ({ page, request }) => {
  const q = await extraQuote(request);
  await page.goto(`/cotizacion/${q.id}?token=${q.token}`);
  await expect(page.getByTestId("quote-total")).toContainText("$42.80");
  await turnstileReady(page);
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("extra-visit-reject").click();
  await expect(page.getByTestId("extra-visit-rejected")).toBeVisible({ timeout: 30_000 });
});
