import { eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { InvoicingService } from "../src/application/invoicing.service.js";
import { SlaService } from "../src/application/sla.service.js";
import { TerminationService } from "../src/application/termination.service.js";
import { UsageService } from "../src/application/usage.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import {
  type Booted,
  type Seeded,
  acceptedPayload,
  bootFact,
  breachPayload,
  checkoutPayload,
  cleanup,
  cleanupLeftovers,
  invoicesOf,
  linesOf,
  meta,
  seedSubscription,
  stubPdf,
} from "./support.js";

/** §14.2 invoicing: proration (T-R2), one invoice per period under concurrency, full month, combo, usage, extra visits, SLA credits. */
let b: Booted;
let inv: InvoicingService;
const since = new Date();
const accounts: string[] = [];
const T0 = new Date("2026-11-07T15:00:00Z");
const DEC = new Date("2026-12-01T12:30:00Z"); // 07:30 Panamá, day 1
const JAN = new Date("2027-01-01T12:30:00Z");

const issue = (accountId: string, at: Date) => b.db.transaction((tx) => inv.issueForAccount(tx, accountId, at));
const amounts = (lines: { source: string; amount: string }[]) => lines.map((l) => `${l.source} ${l.amount}`).sort();

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  inv = b.app.get(InvoicingService);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("invoicing (F2)", () => {
  let s: Seeded;

  it("T-R2: the first invoice is prorated by Panamá days and marked with the guarantee", async () => {
    s = await seedSubscription(b.app, b.db, { start: T0 });
    accounts.push(s.accountId);
    const first = await issue(s.accountId, new Date("2026-11-07T15:01:00Z"));
    expect(first).toMatchObject({ kind: "mensual", period: "2026-11", status: "borrador", firstInvoice: true, subtotal: "395.20", discount: "33.20", taxable: "362.00", itbms: "25.34", total: "387.34", balance: "387.34" });
    expect(first?.number).toMatch(/^FAC-2026-\d{6}$/);
    expect(first?.guaranteeUntil?.toISOString()).toBe("2026-12-07T15:00:00.000Z");
    expect(first?.dueAt.toISOString()).toBe("2026-11-13T05:00:00.000Z");
    expect(amounts(await linesOf(b.db, first!.id))).toEqual(["combo -33.20", "conecta 63.20", "plan 300.00", "usuarios_contratados 32.00"].sort());
    // a second run in the same period is a no-op (refs)
    expect(await issue(s.accountId, new Date("2026-11-08T15:00:00Z"))).toBeNull();
  });

  it("T-T1: the December invoice carries the full month (= monthlyTotal) plus arrears, the accepted extra visit and 3 SLA credits", async () => {
    const usage = b.app.get(UsageService);
    const sla = b.app.get(SlaService);
    const v1 = uuidv7();
    const v2 = uuidv7();
    const v3 = uuidv7();
    const v4 = uuidv7();
    await b.db.transaction(async (tx) => {
      await usage.onUsersUpdated(tx, { accountId: s.accountId, contractId: s.supportContractId!, period: "2026-11", users: 20, contractedUsers: 17, billedUsers: 20, source: "rmm_count" }, meta());
      // accepted + checked out → billed; accepted only; checked out + voided; checked out without acceptance
      await usage.onQuoteAccepted(tx, acceptedPayload({ accountId: s.accountId, visitId: v1, at: new Date("2026-11-20T15:00:00Z"), unitPrice: "40.00" }), meta());
      await usage.onVisitCheckout(tx, checkoutPayload({ accountId: s.accountId, visitId: v1, contractId: s.supportContractId, at: new Date("2026-11-21T18:00:00Z") }), meta());
      await usage.onQuoteAccepted(tx, acceptedPayload({ accountId: s.accountId, visitId: v2, at: new Date("2026-11-22T15:00:00Z") }), meta());
      await usage.onQuoteAccepted(tx, acceptedPayload({ accountId: s.accountId, visitId: v3, at: new Date("2026-11-22T15:00:00Z") }), meta());
      await usage.onVisitCheckout(tx, checkoutPayload({ accountId: s.accountId, visitId: v3, contractId: s.supportContractId, at: new Date("2026-11-23T18:00:00Z") }), meta());
      await usage.onExtraVoided(tx, { visitId: v3, accountId: s.accountId, scheduledAt: "2026-11-23T15:00:00Z", reason: "cancelada", at: "2026-11-23T19:00:00Z" }, meta());
      await usage.onVisitCheckout(tx, checkoutPayload({ accountId: s.accountId, visitId: v4, contractId: s.supportContractId, at: new Date("2026-11-24T18:00:00Z") }), meta());
      // a simulated breach is never stored; three real ones are
      const simulated = await sla.recordBreach(tx, breachPayload({ accountId: s.accountId, contractId: s.supportContractId!, breachedAt: new Date("2026-11-10T15:00:00Z"), period: "2026-11", simulated: true }), meta());
      expect(simulated.stored).toBe(false);
      for (const day of [10, 11, 12]) {
        await sla.recordBreach(tx, breachPayload({ accountId: s.accountId, contractId: s.supportContractId!, breachedAt: new Date(`2026-11-${day}T15:00:00Z`), period: "2026-11" }), meta());
      }
    });
    const dec = await issue(s.accountId, DEC);
    expect(dec).toMatchObject({ kind: "mensual", period: "2026-12", firstInvoice: false, subtotal: "582.00", discount: "158.35", taxable: "423.65", itbms: "29.66", total: "453.31" });
    const lines = await linesOf(b.db, dec!.id);
    expect(amounts(lines)).toEqual(
      ["plan 375.00", "usuarios_contratados 40.00", "conecta 79.00", "combo -41.50", "usuarios_conteo 48.00", "combo -4.80", "visita_extra 40.00", "credito_sla -37.35", "credito_sla -37.35", "credito_sla -37.35"].sort(),
    );
    // the recurring lines alone equal the signed monthlyTotal (452.50 + 31.68 = 484.18)
    const recurring = lines.filter((l) => ["plan", "usuarios_contratados", "conecta"].includes(l.source) || l.ref.startsWith("combo:"));
    expect(recurring.reduce((a, l) => a + Math.round(Number(l.amount) * 100), 0)).toBe(45250);
    const visits = await b.db.select().from(schema.extraVisits).where(eq(schema.extraVisits.accountId, s.accountId));
    expect(visits.find((v) => v.visitId === v1)?.invoiceLineId).toBeTruthy();
    for (const v of [v2, v3, v4]) expect(visits.find((x) => x.visitId === v)?.invoiceLineId ?? null).toBeNull();
    const breaches = await b.db.select().from(schema.slaBreaches).where(eq(schema.slaBreaches.accountId, s.accountId));
    expect(breaches.map((x) => [x.creditAmount, x.creditApplied])).toEqual([
      ["37.35", "37.35"],
      ["37.35", "37.35"],
      ["37.35", "37.35"],
    ]);
  });

  it("concurrent runs for the same account produce one invoice (advisory lock + unique refs)", async () => {
    const [a, c] = await Promise.all([issue(s.accountId, JAN), issue(s.accountId, JAN)]);
    expect([a, c].filter(Boolean)).toHaveLength(1);
    expect((await invoicesOf(b.db, s.accountId)).filter((i) => i.period === "2027-01")).toHaveLength(1);
  });

  it("a later lower count for a billed period is billed as a delta with its combo share", async () => {
    await b.db.transaction((tx) =>
      b.app.get(UsageService).onUsersUpdated(tx, { accountId: s.accountId, contractId: s.supportContractId!, period: "2026-11", users: 19, contractedUsers: 17, billedUsers: 19, source: "rmm_count" }, meta(new Date(Date.now() + 5_000))),
    );
    const feb = await issue(s.accountId, new Date("2027-02-01T12:30:00Z"));
    const lines = await linesOf(b.db, feb!.id);
    const delta = lines.find((l) => l.source === "usuarios_conteo");
    expect(delta).toMatchObject({ amount: "-16.00", description: "Ajuste del conteo de equipos de noviembre de 2026" });
    expect(delta?.ref).toMatch(/:2026-11:v2$/);
    expect(lines.find((l) => l.ref.startsWith("combo_conteo:"))?.amount).toBe("1.60");
  });

  it("the combo leaves the period after Conecta ends (O5), and an accepted catalogue price is billed as accepted (H9)", async () => {
    const t = await seedSubscription(b.app, b.db, { start: T0 });
    accounts.push(t.accountId);
    await issue(t.accountId, new Date("2026-11-07T15:01:00Z"));
    await issue(t.accountId, DEC);
    await b.db.transaction((tx) =>
      b.app.get(TerminationService).onContractCancelled(
        tx,
        { accountId: t.accountId, contractId: t.internetContractId!, kind: "internet", cancelledAt: "2026-12-10T15:00:00Z", effectiveAt: "2026-12-16T05:00:00Z", withinGuarantee: false, exit: "anticipada", renewedCount: 0 },
        meta(),
      ),
    );
    const visit = uuidv7();
    await b.db.transaction(async (tx) => {
      const usage = b.app.get(UsageService);
      await usage.onQuoteAccepted(tx, acceptedPayload({ accountId: t.accountId, visitId: visit, at: new Date("2026-12-20T15:00:00Z"), unitPrice: "35.00" }), meta());
      await usage.onVisitCheckout(tx, checkoutPayload({ accountId: t.accountId, visitId: visit, contractId: t.supportContractId, at: new Date("2026-12-21T18:00:00Z") }), meta());
    });
    const jan = await issue(t.accountId, JAN);
    const lines = await linesOf(b.db, jan!.id);
    expect(amounts(lines)).toEqual(["plan 375.00", "usuarios_contratados 40.00", "visita_extra 35.00"].sort());
    // the unserved Conecta days of December went to a credit note `ajuste` (partial cancellation: no charge)
    const notes = await b.db.select().from(schema.creditNotes).where(eq(schema.creditNotes.accountId, t.accountId));
    expect(notes.map((n) => [n.reason, n.taxable])).toEqual([["ajuste", "40.77"]]);
  });

  it("SLA credits are capped per month and the rest carries over; a 0.00 invoice is still issued (M9)", async () => {
    const u = await seedSubscription(b.app, b.db, { start: T0, internet: false, pt: { slaCreditCapPercent: undefined } });
    accounts.push(u.accountId);
    await issue(u.accountId, new Date("2026-11-07T15:01:00Z"));
    const sla = b.app.get(SlaService);
    await b.db.transaction(async (tx) => {
      for (let i = 0; i < 12; i++) {
        await sla.recordBreach(tx, breachPayload({ accountId: u.accountId, contractId: u.supportContractId!, breachedAt: new Date(Date.UTC(2026, 10, 10, 15, i)), period: "2026-11" }), meta());
      }
    });
    const dec = await issue(u.accountId, DEC);
    // basis 415.00 (no combo), 12 × 41.50 = 498.00 > 415.00: 10 fit, the rest waits
    expect(dec).toMatchObject({ subtotal: "415.00", discount: "415.00", taxable: "0.00", itbms: "0.00", total: "0.00" });
    const jan = await issue(u.accountId, JAN);
    expect(jan).toMatchObject({ discount: "83.00", taxable: "332.00" });
    // capped variant: the same 12 breaches with cap 100 % → 10 credited, 2 at 0.00
    const capped = await seedSubscription(b.app, b.db, { start: T0, internet: false });
    accounts.push(capped.accountId);
    await issue(capped.accountId, new Date("2026-11-07T15:01:00Z"));
    await b.db.transaction(async (tx) => {
      for (let i = 0; i < 11; i++) await sla.recordBreach(tx, breachPayload({ accountId: capped.accountId, contractId: capped.supportContractId!, breachedAt: new Date(Date.UTC(2026, 10, 10, 15, i)), period: "2026-11" }), meta());
    });
    await issue(capped.accountId, DEC);
    const rows = await b.db.select().from(schema.slaBreaches).where(eq(schema.slaBreaches.accountId, capped.accountId));
    expect(rows.filter((r) => r.creditAmount === "41.50")).toHaveLength(10);
    expect(rows.filter((r) => r.creditAmount === "0.00")).toHaveLength(1);
  });

  it("breaches on a Conecta-only contract or while suspended by billing earn no credit", async () => {
    const c = await seedSubscription(b.app, b.db, { start: T0, support: false });
    accounts.push(c.accountId);
    const sla = b.app.get(SlaService);
    const conecta = await b.db.transaction((tx) => sla.recordBreach(tx, breachPayload({ accountId: c.accountId, contractId: c.internetContractId!, breachedAt: new Date("2026-11-10T15:00:00Z"), period: "2026-11" }), meta()));
    expect(conecta).toMatchObject({ stored: true, ignoredReason: "conecta" });
    const d = await seedSubscription(b.app, b.db, { start: T0 });
    accounts.push(d.accountId);
    await b.db.insert(schema.suspensions).values({ id: uuidv7(), accountId: d.accountId, invoiceIds: [], suspendedAt: new Date("2026-11-09T14:00:00Z"), correlationId: uuidv7() });
    const suspended = await b.db.transaction((tx) => sla.recordBreach(tx, breachPayload({ accountId: d.accountId, contractId: d.supportContractId!, breachedAt: new Date("2026-11-10T15:00:00Z"), period: "2026-11" }), meta()));
    expect(suspended).toMatchObject({ stored: true, ignoredReason: "suspendida" });
    const kinds = await b.db.select().from(schema.slaBreachKinds).where(eq(schema.slaBreachKinds.accountId, d.accountId));
    expect(kinds.map((k) => k.ignoredReason)).toEqual(["suspendida"]);
  });
});

describe("A2: resold internet link billed from the signed snapshot", () => {
  it("a full month bills the link as a conecta-source line (code enlace_reventa) outside the combo; the total equals the signed total", async () => {
    const start = new Date("2026-12-01T05:00:00Z"); // 00:00 Panamá, a full December
    const links = [{ site: "TEST Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "TEST Operador" }];
    const s = await seedSubscription(b.app, b.db, { start, pt: { internetLinks: links }, template: "2026-11-A2" });
    accounts.push(s.accountId);
    const dec = await issue(s.accountId, DEC);
    expect(dec).not.toBeNull();
    const lines = await linesOf(b.db, dec!.id);
    const link = lines.find((l) => l.code === "enlace_reventa");
    expect(link).toMatchObject({ source: "conecta", amount: "65.00", description: "Enlace de internet (reventa) — TEST Sede principal — 200 Mbps, TEST Operador — diciembre de 2026" });
    expect(amounts(lines)).toEqual(["combo -41.50", "conecta 65.00", "conecta 79.00", "plan 375.00", "usuarios_contratados 40.00"].sort());
    // 375 + 40 − 41.50 + 79 + 65 = 517.50 taxable, ITBMS 36.23 → 553.73 (fullMonth, the signed total)
    expect(dec).toMatchObject({ taxable: "517.50", itbms: "36.23", total: "553.73" });
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, s.subscriptionId));
    expect(sub!.signedMonthlyTotal).toBe("553.73");
    expect(sub!.templateVersion).toBe("2026-11-A2");
  });
});

describe("A3: other products and services billed from the signed snapshot (written, run by the owner)", () => {
  const ITEMS = [
    { kind: "computadoras" as const, description: "TEST Laptop de 14 pulgadas", qty: 2, unitPrice: "449.99", billing: "unico" as const },
    { kind: "licencias" as const, description: "TEST Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" as const },
  ];

  it("support + Conecta + products: one-time lines once on the first invoice, the monthly line every month, no combo on either", async () => {
    const start = new Date("2026-12-01T05:00:00Z"); // 00:00 Panamá, a full December
    const s = await seedSubscription(b.app, b.db, { start, pt: { items: ITEMS }, template: "2026-11-A3" });
    accounts.push(s.accountId);
    const dec = await issue(s.accountId, DEC);
    expect(dec).not.toBeNull();
    const lines = await linesOf(b.db, dec!.id);
    expect(amounts(lines)).toEqual(["combo -41.50", "conecta 79.00", "plan 375.00", "productos 125.00", "productos 899.98", "usuarios_contratados 40.00"].sort());
    const laptop = lines.find((l) => l.code === "producto_computadoras");
    expect(laptop).toMatchObject({ ref: `producto_unico:${s.subscriptionId}:0`, qty: "2.0000", unitPrice: "449.99", amount: "899.98", period: null });
    const m365 = lines.find((l) => l.code === "producto_licencias");
    expect(m365).toMatchObject({ amount: "125.00", period: "2026-12", description: "Microsoft 365 y licencias: TEST Microsoft 365 Empresa Estándar — diciembre de 2026" });
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, s.subscriptionId));
    expect(sub!.signedMonthlyTotal).toBe("617.93"); // 375 + 40 − 41.50 + 79 + 125 = 577.50, ITBMS 40.43
    const jan = await issue(s.accountId, JAN);
    const janLines = await linesOf(b.db, jan!.id);
    expect(janLines.filter((l) => l.code === "producto_computadoras")).toEqual([]);
    expect(janLines.find((l) => l.code === "producto_licencias")).toMatchObject({ amount: "125.00", period: "2027-01" });
  });

  it("products only, one-time: one invoice with the lines, nothing after", async () => {
    const start = new Date("2026-12-01T05:00:00Z");
    const s = await seedSubscription(b.app, b.db, { start, support: false, internet: false, pt: { items: [ITEMS[0]!] }, template: "2026-11-A3" });
    accounts.push(s.accountId);
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, s.subscriptionId));
    expect(sub).toMatchObject({ status: "activa", signedMonthlyTotal: "0.00" });
    const dec = await issue(s.accountId, DEC);
    expect(dec).toMatchObject({ taxable: "899.98", itbms: "63.00", total: "962.98" });
    expect(await issue(s.accountId, JAN)).toBeNull();
  });

  it("the first invoice waits for the productos row", async () => {
    const start = new Date("2026-12-01T05:00:00Z");
    const s = await seedSubscription(b.app, b.db, { start, internet: false, pt: { items: ITEMS }, template: "2026-11-A3", productos: false });
    accounts.push(s.accountId);
    expect(s.productosContractId).toBeNull();
    expect(s.supportContractId).not.toBeNull();
    expect(await issue(s.accountId, DEC)).toBeNull();
  });
});
