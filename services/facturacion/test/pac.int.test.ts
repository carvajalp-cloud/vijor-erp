import { StorageService } from "@vijor/service-kit";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TerminationService } from "../src/application/termination.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, bootFact, cleanup, cleanupLeftovers, forAccount, invoicesOf, meta, outboxPayloads, seedSubscription } from "./support.js";

/** §14.2 PAC: authorize → emit with the PDF in Garage; RECHAZO / PACCAIDO hooks; retry; credit note rejection (≤ 3 real PDFs). */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
const T0 = new Date("2026-11-07T15:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

beforeAll(async () => {
  b = await bootFact();
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("PAC and emission (F3)", () => {
  it("authorized → FE-SIM- CUFE, fiscal number, PDF and XML in Garage, then factura.emitida", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0 });
    accounts.push(s.accountId);
    const r = await b.sweep.run(at(1), { accountId: s.accountId });
    expect(r.stages).toMatchObject({ issue: 1, pac: 1, emit: 1 });
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toMatchObject({ status: "emitida", pacStatus: "autorizada", pacSimulated: true });
    expect(inv?.cufe).toMatch(/^FE-SIM-/);
    expect(inv?.fiscalNumber).toMatch(/^\d{10}$/);
    expect(inv?.pdfKey).toBe(`facturas/2026/${inv?.number}.pdf`);
    const pdf = await b.app.get(StorageService).get("facturas", inv!.pdfKey!);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const xml = await b.app.get(StorageService).get("facturas", inv!.xmlKey!);
    expect(xml.toString()).toContain("SIN VALIDEZ FISCAL");
    const [emitted] = await outboxPayloads(b.db, "facturacion.factura.emitida.v1", since, forAccount(s.accountId));
    expect(emitted).toMatchObject({ invoiceId: inv?.id, pacSimulated: true, firstInvoice: true, dueDate: "2026-11-12", charge: { mode: "manual" }, total: { amount: "387.34", currency: "USD" } });
    const pdfRes = await request(b.app.getHttpServer()).get(`/api/v1/public/invoices/${inv!.id}/pdf?token=${inv!.publicToken}`).expect(200);
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
  });

  it("RECHAZO → rechazada + documento_fiscal.rechazado {retryable:false} once; retry endpoint resubmits", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0, ruc: "RECHAZO-TEST-1" });
    accounts.push(s.accountId);
    await b.sweep.run(at(1), { accountId: s.accountId });
    await b.sweep.run(at(30), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toMatchObject({ status: "rechazada", pacStatus: "rechazada" });
    const events = await outboxPayloads(b.db, "facturacion.documento_fiscal.rechazado.v1", since, forAccount(s.accountId));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ docKind: "factura", code: "SIM-RUC", retryable: false });
    await request(b.app.getHttpServer()).post(`/api/v1/invoices/${inv!.id}/pac/retry`).send({}).expect(202);
    const [again] = await invoicesOf(b.db, s.accountId);
    expect(again).toMatchObject({ status: "borrador", pacStatus: "pendiente" });
    // still rejected by the PAC: no second internal event for the same code
    await b.sweep.run(at(31), { accountId: s.accountId });
    expect(await outboxPayloads(b.db, "facturacion.documento_fiscal.rechazado.v1", since, forAccount(s.accountId))).toHaveLength(1);
    // not rejected → 409 no_rechazada
    const ok = await seedSubscription(b.app, b.db, { start: T0, ruc: "PACCAIDO-TEST-0" });
    accounts.push(ok.accountId);
    await b.sweep.run(at(1), { accountId: ok.accountId });
    const [pending] = await invoicesOf(b.db, ok.accountId);
    const res = await request(b.app.getHttpServer()).post(`/api/v1/invoices/${pending!.id}/pac/retry`).send({}).expect(409);
    expect(res.body.errors[0].code).toBe("no_rechazada");
  });

  it("PACCAIDO × 3 → backoff 5/15 min and documento_fiscal.rechazado {retryable:true} once", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0, ruc: "PACCAIDO-TEST-1" });
    accounts.push(s.accountId);
    await b.sweep.run(at(1), { accountId: s.accountId });
    let [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv?.pacAttempts).toBe(1);
    expect(inv?.nextPacAt?.toISOString()).toBe(at(6).toISOString());
    await b.sweep.run(at(3), { accountId: s.accountId }); // before the backoff: nothing
    [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv?.pacAttempts).toBe(1);
    await b.sweep.run(at(6), { accountId: s.accountId });
    await b.sweep.run(at(21), { accountId: s.accountId });
    await b.sweep.run(at(90), { accountId: s.accountId });
    [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toMatchObject({ status: "borrador", pacStatus: "pendiente", pacAttempts: 4 });
    const events = await outboxPayloads(b.db, "facturacion.documento_fiscal.rechazado.v1", since, forAccount(s.accountId));
    expect(events.map((e) => [e["retryable"], e["code"]])).toEqual([[true, "error_tecnico"]]);
  });

  it("a credit note the PAC rejects → documento_fiscal.rechazado {docKind nota_credito}", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0, internet: false });
    accounts.push(s.accountId);
    await b.sweep.run(at(1), { accountId: s.accountId });
    await b.db.update(schema.accountRm).set({ ruc: "RECHAZO-TEST-2" }).where(eq(schema.accountRm.accountId, s.accountId));
    await b.db.transaction((tx) =>
      b.app.get(TerminationService).onContractCancelled(
        tx,
        { accountId: s.accountId, contractId: s.supportContractId!, kind: "soporte", cancelledAt: at(60 * 24).toISOString(), effectiveAt: at(60 * 24).toISOString(), withinGuarantee: true },
        meta(),
      ),
    );
    await b.sweep.run(at(60 * 24 + 1), { accountId: s.accountId });
    const [cn] = await b.db.select().from(schema.creditNotes).where(eq(schema.creditNotes.accountId, s.accountId));
    expect(cn).toMatchObject({ reason: "garantia", status: "rechazada", pacStatus: "rechazada" });
    const events = await outboxPayloads(b.db, "facturacion.documento_fiscal.rechazado.v1", since, forAccount(s.accountId));
    expect(events.map((e) => [e["docKind"], e["retryable"]])).toEqual([["nota_credito", false]]);
  });
});
