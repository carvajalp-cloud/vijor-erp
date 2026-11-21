import { and, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PaymentsService } from "../src/application/payments.service.js";
import { SlaService } from "../src/application/sla.service.js";
import { TerminationService } from "../src/application/termination.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import {
  type Booted,
  type Seeded,
  bootFact,
  breachPayload,
  cleanup,
  cleanupLeftovers,
  forAccount,
  invoicesOf,
  linesOf,
  meta,
  outboxPayloads,
  registerMethod,
  seedSubscription,
  stubPdf,
} from "./support.js";

/** §14.2 termination: guarantee (card and manual refunds), early-termination charge, salida_sla, renewal, partial, closing, H5, refund rejected. */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
const T0 = new Date("2026-11-07T15:00:00Z");
const DAY = 86_400_000;
const http = () => request(b.app.getHttpServer());

async function seeded(opts: Parameters<typeof seedSubscription>[2] = { start: T0 }): Promise<Seeded> {
  const s = await seedSubscription(b.app, b.db, opts);
  accounts.push(s.accountId);
  return s;
}

async function cancel(s: Seeded, kind: "soporte" | "internet", x: { cancelledAt: Date; effectiveAt: Date; withinGuarantee?: boolean; exit?: "anticipada" | "salida_sla" | "no_renovacion" | "incumplimiento_proveedor" }) {
  const contractId = kind === "soporte" ? s.supportContractId : s.internetContractId;
  if (!contractId) throw new Error("no such component");
  return b.db.transaction((tx) =>
    b.app.get(TerminationService).onContractCancelled(
      tx,
      {
        accountId: s.accountId,
        contractId,
        kind,
        cancelledAt: x.cancelledAt.toISOString(),
        effectiveAt: x.effectiveAt.toISOString(),
        withinGuarantee: x.withinGuarantee ?? false,
        ...(x.exit ? { exit: x.exit } : {}),
        renewedCount: 0,
      },
      meta(),
    ),
  );
}

const notesOf = (accountId: string) => b.db.select().from(schema.creditNotes).where(eq(schema.creditNotes.accountId, accountId)).orderBy(schema.creditNotes.issuedAt, schema.creditNotes.number);
const subOf = async (id: string) => (await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, id)))[0];

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("guarantee (F8)", () => {
  it("cancellation inside 30 days → net credit notes (T-G2 + Conecta) = the invoice, card refund approved, subscription ends without charge", async () => {
    const s = await seeded();
    await registerMethod(b.app, b.db, s.accountId, "aprobar");
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv?.status).toBe("pagada");
    const at = new Date(T0.getTime() + 10 * DAY);
    await cancel(s, "soporte", { cancelledAt: at, effectiveAt: at, withinGuarantee: true });
    await cancel(s, "internet", { cancelledAt: at, effectiveAt: at, withinGuarantee: true });
    await b.sweep.run(new Date(at.getTime() + 60_000), { accountId: s.accountId });
    const notes = await notesOf(s.accountId);
    expect(notes.map((n) => [n.reason, n.status, n.taxable, n.itbms, n.total])).toEqual([
      ["garantia", "emitida", "298.80", "20.92", "319.72"],
      ["garantia", "emitida", "63.20", "4.42", "67.62"],
    ]);
    const refunds = await b.db.select().from(schema.refunds).where(eq(schema.refunds.creditNoteId, notes[0]!.id));
    expect(refunds.map((r) => [r.status, r.amount])).toEqual([["aprobado", "319.72"]]);
    const [after] = await invoicesOf(b.db, s.accountId);
    expect(after).toMatchObject({ status: "acreditada", balance: "0.00" });
    const done = await outboxPayloads(b.db, "facturacion.reembolso.procesado.v1", since, forAccount(s.accountId));
    expect(done.map((d) => d["status"]).sort()).toEqual(["aprobado", "aprobado"]);
    const emitted = await outboxPayloads(b.db, "facturacion.nota_credito.emitida.v1", since, forAccount(s.accountId));
    expect(emitted.every((e) => e["reason"] === "garantia" && (e["refund"] as { status: string }).status === "pendiente")).toBe(true);
    const sub = await subOf(s.subscriptionId);
    expect(sub).toMatchObject({ status: "terminada" });
    expect(sub?.termination).toMatchObject({ exit: "garantia", charge: "0.00", reason: "garantia" });
    expect((await invoicesOf(b.db, s.accountId)).filter((i) => i.kind === "cierre")).toHaveLength(0);
    // a later month bills nothing
    await b.sweep.run(new Date("2026-12-01T12:30:00Z"), { accountId: s.accountId });
    expect(await invoicesOf(b.db, s.accountId)).toHaveLength(1);
  });

  it("a manually paid invoice → refund `manual` in the credit note and reembolso.procesado {manual}", async () => {
    const s = await seeded({ start: T0, internet: false });
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    await b.app.get(PaymentsService).manualPayment(inv!.id, { amount: inv!.total, paidAt: new Date(T0.getTime() + DAY).toISOString(), reference: "TEST TR", channel: "transferencia" }, undefined);
    const at = new Date(T0.getTime() + 5 * DAY);
    await cancel(s, "soporte", { cancelledAt: at, effectiveAt: at, withinGuarantee: true });
    await b.sweep.run(new Date(at.getTime() + 60_000), { accountId: s.accountId });
    const [cn] = await outboxPayloads(b.db, "facturacion.nota_credito.emitida.v1", since, forAccount(s.accountId));
    expect(cn).toMatchObject({ reason: "garantia", refund: { status: "manual", channel: "manual", amount: { amount: inv!.total, currency: "USD" } } });
    const done = await outboxPayloads(b.db, "facturacion.reembolso.procesado.v1", since, forAccount(s.accountId));
    expect(done.map((d) => d["status"])).toEqual(["manual"]);
  });

  it("a refund the gateway rejects → reembolso.procesado {rechazado} with the error", async () => {
    const s = await seeded({ start: T0, internet: false });
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    const started = await http().post(`/api/v1/public/invoices/${inv!.id}/pay?token=${inv!.publicToken}`).send({ gateway: "tarjeta" }).expect(200);
    await b.app.get(PaymentsService).completeSimulatedSession(started.body.sessionId, { outcome: "aprobado", behaviour: "rechazar", at: new Date(T0.getTime() + DAY) });
    const at = new Date(T0.getTime() + 5 * DAY);
    await cancel(s, "soporte", { cancelledAt: at, effectiveAt: at, withinGuarantee: true });
    await b.sweep.run(new Date(at.getTime() + 60_000), { accountId: s.accountId });
    const done = await outboxPayloads(b.db, "facturacion.reembolso.procesado.v1", since, forAccount(s.accountId));
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ status: "rechazado", channel: "tarjeta" });
    expect(String(done[0]?.["error"])).toContain("rechazado");
  });
});

describe("termination (F9)", () => {
  it("early termination (S1): partial cancellation is `ajuste`, the last is `terminacion` (T-G3), closing invoice 200 × 5 ÷ 12 + ITBMS", async () => {
    // started in August (outside the guarantee as of today, so the preview is a real early termination)
    const s = await seeded({ start: new Date("2026-08-07T15:00:00Z") });
    await registerMethod(b.app, b.db, s.accountId, "aprobar");
    for (const at of ["2026-08-07T15:01:00Z", "2027-02-01T12:30:00Z"]) await b.sweep.run(new Date(at), { accountId: s.accountId });
    const end = new Date("2027-02-21T05:00:00Z");
    const preview = await http().get(`/api/v1/contracts/${s.supportContractId}/termination-preview?exit=anticipada&effectiveDate=2027-02-20`).expect(200);
    expect(preview.body).toMatchObject({ exit: "anticipada", charge: "0.00", reason: "parcial", lastComponent: false, effectiveAt: end.toISOString() });
    await cancel(s, "internet", { cancelledAt: new Date("2027-02-05T15:00:00Z"), effectiveAt: end, exit: "anticipada" });
    const preview2 = await http().get(`/api/v1/contracts/${s.supportContractId}/termination-preview?exit=anticipada&effectiveDate=2027-02-20`).expect(200);
    expect(preview2.body).toMatchObject({ charge: "83.33", monthsLeft: 5, reason: "cobrado", lastComponent: true, installationValue: "200.00", installationWaived: true });
    await cancel(s, "soporte", { cancelledAt: new Date("2027-02-05T15:00:00Z"), effectiveAt: end, exit: "anticipada" });
    const notes = await notesOf(s.accountId);
    expect(notes.map((n) => n.reason).sort()).toEqual(["ajuste", "terminacion"]);
    const term = notes.find((n) => n.reason === "terminacion");
    expect(term).toMatchObject({ subtotal: "118.57", discount: "11.86", taxable: "106.71", itbms: "7.47", total: "114.18" });
    await b.sweep.run(new Date(end.getTime() + 3_600_000), { accountId: s.accountId });
    const closing = (await invoicesOf(b.db, s.accountId)).find((i) => i.kind === "cierre");
    expect(closing).toMatchObject({ subtotal: "83.33", itbms: "5.83", total: "89.16", status: "pagada" });
    expect((await linesOf(b.db, closing!.id)).map((l) => l.description)).toEqual(["Cargo por terminación anticipada: instalación de $200.00 ÷ 12 × 5 meses"]);
    expect((await subOf(s.subscriptionId))?.termination).toMatchObject({ exit: "anticipada", charge: "83.33", monthsLeft: 5, reason: "cobrado" });
  });

  it("preview `at` (dev|test): the guarantee window is checked against the simulated instant, not the real clock", async () => {
    // started yesterday: by the real clock the contract is inside the 30-day guarantee
    const start = new Date(Date.now() - DAY);
    const s = await seeded({ start, internet: false });
    const effective = new Date(start.getTime() + 45 * DAY).toISOString().slice(0, 10);
    const url = `/api/v1/contracts/${s.supportContractId}/termination-preview?exit=anticipada&effectiveDate=${effective}`;
    const real = await http().get(url).expect(200);
    expect(real.body).toMatchObject({ exit: "garantia", charge: "0.00", reason: "garantia" });
    const at = new Date(start.getTime() + 31 * DAY).toISOString();
    const simulated = await http().get(`${url}&at=${encodeURIComponent(at)}`).expect(200);
    expect(simulated.body.exit).toBe("anticipada");
    expect(simulated.body.reason).not.toBe("garantia");
    // still inside the window at start + 29 d → garantia
    const inside = await http().get(`${url}&at=${encodeURIComponent(new Date(start.getTime() + 29 * DAY).toISOString())}`).expect(200);
    expect(inside.body).toMatchObject({ exit: "garantia", reason: "garantia" });
    await http().get(`${url}&at=ayer`).expect(400);
  });

  it("salida_sla: eligible (3 breaches in 90 days) → no charge; not eligible → charge + warning salida_sla_no_verificada", async () => {
    const ok = await seeded({ start: T0, internet: false });
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: ok.accountId });
    await b.db.transaction(async (tx) => {
      for (const d of [10, 20, 30]) {
        await b.app.get(SlaService).recordBreach(tx, breachPayload({ accountId: ok.accountId, contractId: ok.supportContractId!, breachedAt: new Date(T0.getTime() + d * DAY), period: "2026-11" }), meta());
      }
    });
    const end = new Date("2027-01-16T05:00:00Z");
    await cancel(ok, "soporte", { cancelledAt: new Date(T0.getTime() + 35 * DAY), effectiveAt: end, exit: "salida_sla" });
    await b.sweep.run(new Date(end.getTime() + 3_600_000), { accountId: ok.accountId });
    expect((await subOf(ok.subscriptionId))?.termination).toMatchObject({ exit: "salida_sla", charge: "0.00", reason: "salida_sla" });

    const no = await seeded({ start: T0, internet: false });
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: no.accountId });
    await cancel(no, "soporte", { cancelledAt: new Date(T0.getTime() + 35 * DAY), effectiveAt: end, exit: "salida_sla" });
    await b.sweep.run(new Date(end.getTime() + 3_600_000), { accountId: no.accountId });
    const t = (await subOf(no.subscriptionId))?.termination as Record<string, unknown>;
    expect(t).toMatchObject({ exit: "salida_sla", reason: "cobrado", warning: "salida_sla_no_verificada" });
    expect(t["charge"]).not.toBe("0.00");
  });

  it("a renewed period ends without charge", async () => {
    const s = await seeded({ start: T0, internet: false });
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: s.accountId });
    await b.db.update(schema.subscriptions).set({ renewedCount: 1 }).where(eq(schema.subscriptions.id, s.subscriptionId));
    // a non-renewal needs no date: it ends at the current term end
    const nr = await http().get(`/api/v1/contracts/${s.supportContractId}/termination-preview?exit=no_renovacion`).expect(200);
    expect(nr.body).toMatchObject({ charge: "0.00", effectiveAt: (await subOf(s.subscriptionId))?.endAt.toISOString() });
    const end = new Date("2027-01-16T05:00:00Z");
    await cancel(s, "soporte", { cancelledAt: new Date(T0.getTime() + 35 * DAY), effectiveAt: end, exit: "anticipada" });
    await b.sweep.run(new Date(end.getTime() + 3_600_000), { accountId: s.accountId });
    expect((await subOf(s.subscriptionId))?.termination).toMatchObject({ charge: "0.00", reason: "renovado" });
    expect((await invoicesOf(b.db, s.accountId)).filter((i) => i.kind === "cierre")).toHaveLength(0);
  });

  it("H5: SLA credits left at the end go first on the closing invoice, then as `credito_sla` credit notes, the rest is recorded", async () => {
    const s = await seeded({ start: T0, internet: false, pt: { slaCreditCapPercent: undefined } });
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: s.accountId });
    await b.db.transaction(async (tx) => {
      for (let i = 0; i < 12; i++) {
        await b.app.get(SlaService).recordBreach(tx, breachPayload({ accountId: s.accountId, contractId: s.supportContractId!, breachedAt: new Date(Date.UTC(2026, 10, 9, 15, i)), period: "2026-11" }), meta());
      }
    });
    const end = new Date("2026-11-20T05:00:00Z");
    await cancel(s, "soporte", { cancelledAt: new Date("2026-11-12T15:00:00Z"), effectiveAt: end, exit: "anticipada" });
    await b.sweep.run(new Date(end.getTime() + 3_600_000), { accountId: s.accountId });
    const closing = (await invoicesOf(b.db, s.accountId)).find((i) => i.kind === "cierre");
    expect(closing).toMatchObject({ taxable: "0.00", total: "0.00" });
    const sla = (await notesOf(s.accountId)).filter((n) => n.reason === "credito_sla");
    expect(sla.length).toBeGreaterThan(0);
    const lines = await b.db.select().from(schema.creditNoteLines).where(and(eq(schema.creditNoteLines.creditNoteId, sla[0]!.id)));
    expect(lines.every((l) => l.invoiceLineId === null && l.ref.startsWith("sla_cierre:"))).toBe(true);
    const [first] = (await invoicesOf(b.db, s.accountId)).filter((i) => i.kind !== "cierre");
    const credited = (await notesOf(s.accountId)).filter((n) => n.invoiceId === first!.id).reduce((a, n) => a + Math.round(Number(n.taxable) * 100), 0);
    expect(credited).toBeLessThanOrEqual(Math.round(Number(first!.taxable) * 100));
    expect(Number(((await subOf(s.subscriptionId))?.termination as { slaCreditUnapplied?: string }).slaCreditUnapplied ?? "0")).toBeGreaterThan(0);
  });
});

describe("A3: the guarantee never credits a product line (written, run by the owner)", () => {
  const ITEMS = [
    { kind: "computadoras" as const, description: "TEST Laptop", qty: 1, unitPrice: "500.00", billing: "unico" as const },
    { kind: "licencias" as const, description: "TEST Microsoft 365", qty: 10, unitPrice: "12.50", billing: "mensual" as const },
  ];

  it("support cancelled inside 30 days gets its guarantee note; the products row only gets the unused days of its monthly line", async () => {
    const s = await seeded({ start: T0, internet: false, pt: { items: ITEMS }, template: "2026-11-A3" });
    expect(s.productosContractId).not.toBeNull();
    await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toBeDefined();
    const at = new Date(T0.getTime() + 10 * DAY);
    await cancel(s, "soporte", { cancelledAt: at, effectiveAt: at, withinGuarantee: true });
    // even if a guarantee exit reached billing for the products row, only the unused monthly days are credited
    await b.db.transaction((tx) =>
      b.app.get(TerminationService).onContractCancelled(
        tx,
        { accountId: s.accountId, contractId: s.productosContractId!, kind: "productos", cancelledAt: at.toISOString(), effectiveAt: at.toISOString(), withinGuarantee: true, exit: "garantia", renewedCount: 0 },
        meta(),
      ),
    );
    await b.sweep.run(new Date(at.getTime() + 60_000), { accountId: s.accountId });
    const lines = await linesOf(b.db, inv!.id);
    const laptop = lines.find((l) => l.code === "producto_computadoras");
    const m365 = lines.find((l) => l.code === "producto_licencias");
    expect(laptop).toMatchObject({ source: "productos", amount: "500.00" });
    expect(Math.abs(Number(laptop!.creditedAmount))).toBe(0);
    expect(Math.abs(Number(m365!.creditedAmount))).toBeGreaterThan(0);
    expect(Math.abs(Number(m365!.creditedAmount))).toBeLessThan(Number(m365!.amount));
    const notes = await notesOf(s.accountId);
    expect(notes.map((n) => n.reason).sort()).toEqual(["garantia", "terminacion"].sort());
  });
});
