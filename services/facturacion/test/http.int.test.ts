import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SettingsService } from "../src/application/settings.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, bootFact, cleanup, cleanupLeftovers, invoicesOf, outboxPayloads, seedSubscription, stubPdf } from "./support.js";

/** §14.2 rev 2: /status, dev holds (H1b), fixtures (M13), BILLING_ENABLED=false (M11), staff reads and the termination preview errors. */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
const http = () => request(b.app.getHttpServer());

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("HTTP and dev tools", () => {
  it("/status reports the modes, the gateways (pull ones apart) and the cutover", async () => {
    const r = await http().get("/api/v1/status").expect(200);
    expect(r.body).toMatchObject({ envName: "test", billingEnabled: true, paymentsMode: "simulated", pacMode: "simulated", gateways: ["tarjeta", "ach", "yappy"], pullGateways: ["tarjeta", "ach"], countedUsersBilling: true });
    expect(new Date(r.body.eventsSince).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("H1b: a held account is skipped by the scope of a normal run but billed by /dev/billing/run", async () => {
    const start = new Date(Date.now() - 2 * 86_400_000);
    const s = await seedSubscription(b.app, b.db, { start });
    accounts.push(s.accountId);
    await http().post("/api/v1/dev/billing/hold").send({ on: true, accountId: s.accountId }).expect(200);
    const scope = await b.app.get(SettingsService).defaultScope(b.db);
    expect(scope.excluded).toContain(s.accountId);
    // a prefix hold matches by company
    const byPrefix = await http().post("/api/v1/dev/billing/hold").send({ on: true, companyPrefix: s.company.slice(0, 20) }).expect(200);
    expect(byPrefix.body.companyPrefixes).toContain(s.company.slice(0, 20));
    await http().post("/api/v1/dev/billing/hold").send({ on: false, companyPrefix: s.company.slice(0, 20) }).expect(200);
    const run = await http().post("/api/v1/dev/billing/run").send({ accountId: s.accountId }).expect(200);
    expect(run.body.stages).toMatchObject({ issue: 1, pac: 1, emit: 1 });
    expect(await invoicesOf(b.db, s.accountId)).toHaveLength(1);
    await http().post("/api/v1/dev/billing/hold").send({ on: true }).expect(400);
  });

  it("M13: /dev/fixtures/billing → a held TEST account with an emitted simulated invoice and an open setup", async () => {
    await http().post("/api/v1/dev/fixtures/billing").send({ company: "Sin prefijo" }).expect(400);
    const r = await http().post("/api/v1/dev/fixtures/billing").send({ company: "TEST Fact fixture e2e" }).expect(201);
    accounts.push(r.body.accountId);
    expect(r.body).toMatchObject({ invoiceStatus: "emitida" });
    expect(r.body.invoiceToken).toMatch(/^[0-9a-f]{48}$/);
    expect(await b.app.get(SettingsService).isHeld(b.db, r.body.accountId)).toBe(true);
    const view = await http().get(`/api/v1/public/invoices/${r.body.invoiceId}?token=${r.body.invoiceToken}`).expect(200);
    expect(view.body).toMatchObject({ status: "emitida", pacSimulated: true, payGateways: ["yappy", "tarjeta"] });
    expect(view.body.cufe).toMatch(/^FE-SIM-/);
    await http().get(`/api/v1/public/payment-setups/${r.body.setupId}?token=${r.body.setupToken}`).expect(200);
    // staff reads
    const list = await http().get(`/api/v1/invoices?accountId=${r.body.accountId}`).expect(200);
    expect(list.body).toHaveLength(1);
    const detail = await http().get(`/api/v1/invoices/${r.body.invoiceId}`).expect(200);
    expect(detail.body.lines.length).toBeGreaterThanOrEqual(4);
    expect(detail.body.publicUrl).toContain(`/factura/${r.body.invoiceId}?token=`);
    const acc = await http().get(`/api/v1/accounts/${r.body.accountId}/billing`).expect(200);
    expect(acc.body).toMatchObject({ suspension: null, balance: view.body.total, slaExit: { eligible: false } });
    expect(acc.body.subscriptions[0].priceTerms.supportPlan.price).toBe("375.00");
    expect(acc.body.openSetups).toHaveLength(1);
    await http().get(`/api/v1/sla-breaches?accountId=${r.body.accountId}`).expect(200, []);
    const overdue = await http().get(`/api/v1/invoices?overdue=true&accountId=${r.body.accountId}`).expect(200);
    expect(overdue.body).toHaveLength(0);
    await http().get("/api/v1/invoices?limit=500").expect(400);
  });

  it("M11: with BILLING_ENABLED=false the sweep only expires setups and writes that bill answer 409 facturacion_desactivada", async () => {
    const s = await seedSubscription(b.app, b.db, { start: new Date(Date.now() - 86_400_000) });
    accounts.push(s.accountId);
    const env = b.env as { BILLING_ENABLED: boolean };
    try {
      env.BILLING_ENABLED = false;
      const r = await b.sweep.run(new Date(), { accountId: s.accountId });
      expect(r.stages).toMatchObject({ issue: "off", pac: "off", charge: "off", dunning: "off", suspend: "off", close: "off", refunds: "off" });
      expect(typeof r.stages.expireSetups).toBe("number");
      expect(await invoicesOf(b.db, s.accountId)).toHaveLength(0);
      const res = await http().post("/api/v1/dev/billing/run").send({ accountId: s.accountId }).expect(409);
      expect(res.body.errors[0].code).toBe("facturacion_desactivada");
      expect((await http().get("/api/v1/status").expect(200)).body.billingEnabled).toBe(false);
    } finally {
      env.BILLING_ENABLED = true;
    }
    // the subscription and its ledgers were kept
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, s.subscriptionId));
    expect(sub?.status).toBe("activa");
  });

  it("termination preview: unknown contract 404; validation 400; a dev outbox read is limited to facturacion.*", async () => {
    await http().get("/api/v1/contracts/00000000-0000-4000-8000-000000000000/termination-preview?exit=anticipada&effectiveDate=2027-01-01").expect(404);
    await http().get("/api/v1/contracts/00000000-0000-4000-8000-000000000000/termination-preview?exit=otra&effectiveDate=2027-01-01").expect(400);
    await http().get("/api/v1/contracts/00000000-0000-4000-8000-000000000000/termination-preview?exit=anticipada").expect(400);
    await http().get("/api/v1/dev/outbox?subject=clientes.cuenta.creada.v1").expect(200, []);
    const rows = await http().get("/api/v1/dev/outbox?subject=facturacion.factura.emitida.v1&limit=5").expect(200);
    expect(Array.isArray(rows.body)).toBe(true);
    expect((await outboxPayloads(b.db, "facturacion.factura.emitida.v1", since)).length).toBeGreaterThan(0);
  });
});
