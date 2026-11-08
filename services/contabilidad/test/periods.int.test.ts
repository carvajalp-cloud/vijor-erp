import "reflect-metadata";

import { auditLog, encodeDevUser } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

import {
  type Booted,
  PLAN_40125,
  bootConta,
  cleanup,
  creditNotePayload,
  customer,
  docByKey,
  entryOf,
  invoicePayload,
  meta,
  outboxPayloads,
  pa,
  setLag,
  shape,
  snapshotRoles,
} from "./support.js";

/** CONTRACT §17.2 contabilidad — periods (D9–D11), dismissal (B6) and reversals (D12). Periods 2001-04 … 2001-07 only. */
let b: Booted;
const customers: string[] = [];
const ADMIN = { sub: "test-admin", name: "TEST Admin" };
const contador = { "x-vijor-dev-user": encodeDevUser({ sub: "test-contador", name: "TEST Contador", roles: ["contador"] }) };
const sorted = (xs: string[]) => [...xs].sort();

beforeAll(async () => {
  b = await bootConta();
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, customers, b.since);
    await b.app.close();
  }
});

async function cust() {
  const c = await customer(b);
  customers.push(c.accountId);
  return c;
}
const tx = <R>(fn: (t: Parameters<Parameters<Booted["db"]["transaction"]>[0]>[0]) => Promise<R>) => b.db.transaction(fn);
const http = () => request(b.app.getHttpServer());

describe("close and reopen (D10, D11)", () => {
  it("refuses a month still running, a month with pending documents and in-flight data; closes, emits the event, refuses twice", async () => {
    const c = await cust();
    // month not ended in Panamá time (2001-04-30 23:59 Panamá is still April)
    await http().post("/api/v1/periods/2001-04/close").send({ at: pa(2001, 4, 30, 23, 59).toISOString() }).expect(409);
    // a pending (datos_invalidos) document dated in April
    const bad = invoicePayload(c, pa(2001, 4, 10), { lines: [{ source: "plan", amount: "150.00" }], subtotal: "160.00", discount: "0.00", itbms: "11.20", total: "171.20" });
    await tx((t) => b.posting.recordInvoice(t, bad, meta()));
    const badDoc = await docByKey(b.db, `factura:${bad.invoiceId}`);
    expect(badDoc).toMatchObject({ status: "pendiente", errorCode: "datos_invalidos" });
    const may1 = pa(2001, 5, 1, 8).toISOString();
    const pending = await http().post("/api/v1/periods/2001-04/close").send({ at: may1 }).expect(409);
    expect(pending.body.detail).toBe("Hay documentos de ese mes sin asiento. Resuélvelos antes de cerrar.");

    // dismiss it (B6): ignorado, audited, error code kept — then the month closes
    await http().post(`/api/v1/source-documents/${badDoc!.id}/dismiss`).send({ reason: "corto" }).expect(400);
    await http().post(`/api/v1/source-documents/${badDoc!.id}/dismiss`).set(contador).send({ reason: "TEST la factura se registra por fuera" }).expect(200, { status: "ignorado" });
    expect(await docByKey(b.db, `factura:${bad.invoiceId}`)).toMatchObject({ status: "ignorado", errorCode: "datos_invalidos", dismissReason: "TEST la factura se registra por fuera" });
    const audit = await b.db.select().from(auditLog).where(and(eq(auditLog.entity, "SourceDocument"), eq(auditLog.entityId, badDoc!.id)));
    expect(audit.some((a) => JSON.stringify(a.after).includes("TEST la factura se registra por fuera"))).toBe(true);
    await http().post(`/api/v1/source-documents/${badDoc!.id}/dismiss`).send({ reason: "TEST otra vez el mismo" }).expect(409);

    // in-flight facturacion data (stubbed lag) → datos_en_camino
    setLag(b.lag, 3);
    let inflight: request.Response;
    try {
      inflight = await http().post("/api/v1/periods/2001-04/close").send({ at: may1 }).expect(409);
    } finally {
      setLag(b.lag, 0);
    }
    expect(inflight.body.detail).toBe("Todavía están llegando movimientos de facturación. Intenta de nuevo en un minuto.");

    const inv = invoicePayload(c, pa(2001, 4, 12), PLAN_40125);
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    const closed = await http().post("/api/v1/periods/2001-04/close").set(contador).send({ at: may1 }).expect(200);
    expect(closed.body).toMatchObject({ period: "2001-04", status: "cerrado", closeCount: 1 });
    const again = await http().post("/api/v1/periods/2001-04/close").send({ at: may1 }).expect(409);
    expect(again.body.detail).toBe("Ese período ya está cerrado.");
    const ev = await outboxPayloads(b.db, "contabilidad.periodo.cerrado.v1", b.since, (p) => p["period"] === "2001-04");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ entries: 1, debit: { amount: "401.25", currency: "USD" }, credit: { amount: "401.25", currency: "USD" }, closeCount: 1, closedBy: { sub: "test-contador" } });

    // reopen: admin only, reason ≥ 10, then ya_abierto
    await http().post("/api/v1/periods/2001-04/reopen").set(contador).send({ reason: "TEST reabrir el mes" }).expect(403);
    await http().post("/api/v1/periods/2001-04/reopen").send({ reason: "corto" }).expect(400);
    await http().post("/api/v1/periods/2001-04/reopen").send({ reason: "TEST reabrir el mes de abril" }).expect(200);
    const reopened = await outboxPayloads(b.db, "contabilidad.periodo.reabierto.v1", b.since, (p) => p["period"] === "2001-04");
    expect(reopened[0]).toMatchObject({ reason: "TEST reabrir el mes de abril", reopenedBy: { sub: "dev" } });
    await http().post("/api/v1/periods/2001-04/reopen").send({ reason: "TEST reabrir el mes de abril" }).expect(409);
    const list = (await http().get("/api/v1/periods").expect(200)).body as { period: string; status: string; closeCount: number }[];
    expect(list.find((p) => p.period === "2001-04")).toMatchObject({ status: "abierto", closeCount: 1 });
    await http().post("/api/v1/periods/2001-4/close").send({}).expect(400);
  });

  it("refuses the dev `at` outside dev|test (400 solo_desarrollo)", async () => {
    const env = b.env as { ENV_NAME: string };
    env.ENV_NAME = "staging";
    try {
      const res = await http().post("/api/v1/periods/2001-07/close").send({ at: pa(2001, 8, 1).toISOString() }).expect(400);
      expect(res.body.detail).toBe("Solo disponible en desarrollo.");
    } finally {
      env.ENV_NAME = "test";
    }
  });

  it("a document dated in a closed month posts late into the next open month; a close waiting on a posting never lets it into the closed month", async () => {
    const c = await cust();
    await b.periods.close("2001-05", ADMIN, pa(2001, 6, 1, 8));
    const inv = invoicePayload(c, pa(2001, 5, 20), PLAN_40125);
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    const { entry } = await entryOf(b.db, `factura:${inv.invoiceId}`);
    expect(entry).toMatchObject({ period: "2001-06", entryDate: "2001-06-01", late: true, documentDate: "2001-05-20" });
    expect(entry?.memo).toContain(" · documento de mayo de 2001 (período cerrado)");

    // concurrent: a transaction closes 2001-06 and holds the row; a posting dated in June waits on FOR SHARE and lands in July
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const closer = b.db.transaction(async (t) => {
      await t.insert(schema.periods).values({ period: "2001-06", tenantId: b.env.TENANT_ID }).onConflictDoNothing();
      await t.select().from(schema.periods).where(and(eq(schema.periods.tenantId, b.env.TENANT_ID), eq(schema.periods.period, "2001-06"))).for("update");
      await t.update(schema.periods).set({ status: "cerrado", closeCount: 1 }).where(and(eq(schema.periods.tenantId, b.env.TENANT_ID), eq(schema.periods.period, "2001-06")));
      locked();
      await gate;
    });
    await isLocked;
    const june = invoicePayload(c, pa(2001, 6, 15), PLAN_40125);
    const posting = tx((t) => b.posting.recordInvoice(t, june, meta()));
    await new Promise((r) => setTimeout(r, 300));
    release();
    await closer;
    await posting;
    const late = await entryOf(b.db, `factura:${june.invoiceId}`);
    expect(late.entry).toMatchObject({ period: "2001-07", late: true });
  });
});

describe("reversal and repost (D12, F2)", () => {
  it("reverses into the original month while open, reposts with the current mapping, refuses twice and refuses reversing a reversal", async () => {
    const restore = await snapshotRoles(b.db);
    try {
      const c = await cust();
      const inv = invoicePayload(c, pa(2001, 6, 2), PLAN_40125);
      const nc = creditNotePayload(inv, pa(2001, 6, 3), { subtotal: "375.00", itbms: "26.25", total: "401.25", reason: "ajuste" });
      await tx((t) => b.posting.recordInvoice(t, inv, meta()));
      await tx((t) => b.posting.recordCreditNote(t, nc, meta()));
      const key = `nota_credito:${nc.creditNoteId}`;
      const orig = await entryOf(b.db, key);
      expect(orig.entry?.period).toBe("2001-07"); // June was closed by the previous test → late into July
      // the accountant decides "ajuste" credit notes belong to another account: map nc_ajuste to 4911 and repost
      const accounts = await b.chart.accounts();
      const nc4911 = accounts.find((a) => a.code === "4911");
      await b.chart.setRole("nc_ajuste", nc4911!.id, { sub: "test" });

      const out = await b.entries.reverse(orig.entry!.id, { reason: "TEST cuenta equivocada", repost: true }, ADMIN, pa(2001, 8, 3));
      expect(out.reversal).toMatchObject({ kind: "reverso", period: "2001-07", entryDate: orig.entry!.entryDate, reverses: orig.entry!.id, reason: "TEST cuenta equivocada" });
      expect(out.repost).toMatchObject({ kind: "automatico", period: "2001-07" });
      const [rev] = await b.db.select().from(schema.journalEntries).where(eq(schema.journalEntries.businessKey, `reverso:${orig.entry!.id}`));
      const revLines = await b.posting.linesOf(b.db as never, rev!.id);
      expect(sorted(shape(revLines))).toEqual(sorted(["nc_ajuste 0.00/375.00", "itbms_por_pagar 0.00/26.25", "cxc_clientes 401.25/0.00"]));
      expect(revLines.every((l) => l.description.startsWith("Reverso: "))).toBe(true);
      const re = await entryOf(b.db, key, 2);
      expect(re.lines.find((l) => l.role === "nc_ajuste")?.accountCode).toBe("4911");
      expect((await docByKey(b.db, key))).toMatchObject({ revision: 2, entryId: re.entry!.id });
      const [after] = await b.db.select().from(schema.journalEntries).where(eq(schema.journalEntries.id, orig.entry!.id));
      expect(after).toMatchObject({ reversedByEntryId: rev!.id, totalDebit: "401.25" });

      const twice = await http().post(`/api/v1/entries/${orig.entry!.id}/reverse`).send({ reason: "TEST otra vez", repost: false }).expect(409);
      expect(twice.body.detail).toBe("Ese asiento ya fue revertido.");
      const ofReversal = await http().post(`/api/v1/entries/${rev!.id}/reverse`).send({ reason: "TEST revertir reverso", repost: false }).expect(409);
      expect(ofReversal.body.detail).toBe("Un asiento de reverso no se puede revertir.");
      await http().patch(`/api/v1/entries/${orig.entry!.id}`).send({ memo: "x" }).expect(404);
      await http().delete(`/api/v1/entries/${orig.entry!.id}`).expect(404);
      const detail = await http().get(`/api/v1/entries/${re.entry!.id}`).expect(200);
      expect(detail.body).toMatchObject({ businessKey: `asiento:${key}#2`, sourceDocument: { kind: "nota_credito", documentNumber: nc.number, cufe: nc.cufe } });
      expect(out.reversal).toMatchObject({ businessKey: `reverso:${orig.entry!.id}` });
      expect(detail.body.lines).toHaveLength(3);
    } finally {
      await restore();
    }
  });

  it("reverses into the first open month ≥ today when the original month is closed", async () => {
    const c = await cust();
    const inv = invoicePayload(c, pa(2001, 7, 5), PLAN_40125);
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    const orig = await entryOf(b.db, `factura:${inv.invoiceId}`);
    expect(orig.entry?.period).toBe("2001-07");
    await b.periods.close("2001-07", ADMIN, pa(2001, 8, 1, 8));
    const out = await b.entries.reverse(orig.entry!.id, { reason: "TEST mes cerrado", repost: false }, ADMIN, pa(2001, 8, 3));
    expect(out.reversal).toMatchObject({ period: "2001-08", entryDate: "2001-08-03" });
    expect(out.repost).toBeUndefined();
  });
});
