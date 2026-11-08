import { DEV_USER_HEADER, PdfService, StorageService, encodeDevUser } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SettingsService } from "../src/application/settings.service.js";
import { TerminationService } from "../src/application/termination.service.js";
import { portalInvoiceStatus } from "../src/application/views.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, type Seeded, bootFact, cleanup, cleanupLeftovers, invoicesOf, meta, outboxPayloads, seedSubscription } from "./support.js";

/**
 * Phase 5 (CONTRACT §5.3, §16.2): the portal API of facturacion. Isolation between two TEST accounts (and another
 * tenant), the four customer statuses, PDF downloads, the payment-method link (reused, silent, createdBy = the portal
 * user), `invoiceBalanceAfter` on credit notes, the access log (`facturacion.consulta.registrada`) and the fixture
 * with an existing `accountId`. Portal calls use the kit's `x-vijor-dev-user` header under AUTH_DISABLED.
 */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
const http = () => request(b.app.getHttpServer());
const DAY = 86_400_000;
const CONSULTA = "facturacion.consulta.registrada.v1";

type DevUser = Parameters<typeof encodeDevUser>[0];
const portalUser = (accountId: string): DevUser => ({
  sub: `test-portal-${accountId.slice(-12)}`,
  name: "TEST Cliente Portal",
  email: "cliente.portal@vijor.test",
  roles: ["cliente"],
  accountId,
  clientId: "portal",
});
const as = (u: DevUser) => ({ [DEV_USER_HEADER]: encodeDevUser(u) });
const asCustomer = (accountId: string) => as(portalUser(accountId));

/** Reads a binary answer (PDF) into a Buffer (superagent parser signature). */
type ParseFn = Parameters<ReturnType<ReturnType<typeof request>["get"]>["parse"]>[0];
const binary: Extract<ParseFn, (res: never, callback: never) => void> = (res, cb) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer) => chunks.push(c));
  stream.on("end", () => cb(null, Buffer.concat(chunks)));
};

/** The recorder writes after the answer (interceptor); poll the outbox briefly. */
async function eventually<T>(read: () => Promise<T[]>, expected: number, ms = 4000): Promise<T[]> {
  const until = Date.now() + ms;
  let rows = await read();
  while (rows.length < expected && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 150));
    rows = await read();
  }
  return rows;
}

const consultas = (accountId: string, match: (p: Record<string, unknown>) => boolean) =>
  outboxPayloads(b.db, CONSULTA, since, (p) => p["accountId"] === accountId && match(p));

/** A seeded account whose first invoice was issued, authorized and emitted at `start + 1 min`. */
async function emitted(start: Date, opts: { internet?: boolean } = {}): Promise<Seeded & { invoiceId: string }> {
  const s = await seedSubscription(b.app, b.db, { start, ...opts });
  accounts.push(s.accountId);
  await b.sweep.run(new Date(start.getTime() + 60_000), { accountId: s.accountId });
  const [inv] = await invoicesOf(b.db, s.accountId);
  if (inv?.status !== "emitida") throw new Error(`fixture invoice not emitted: ${inv?.status}`);
  return { ...s, invoiceId: inv.id };
}

let A: Seeded & { invoiceId: string };
let B: Seeded & { invoiceId: string };
let otherTenantInvoiceId = "";

beforeAll(async () => {
  b = await bootFact();
  // No Gotenberg/Garage in this file (§17.6): plain overrides, not spies, because the preset's restoreMocks would undo
  // spies before each test while the PDFs of beforeAll are read in the tests.
  const fake = Buffer.from("%PDF-1.4 TEST");
  const pdf = b.app.get(PdfService);
  const storage = b.app.get(StorageService);
  pdf.fromHtml = () => Promise.resolve(fake);
  storage.put = (bucket, key) => Promise.resolve({ bucket, key });
  storage.get = () => Promise.resolve(fake);
  await cleanupLeftovers(b.db);
  const now = Date.now();
  A = await emitted(new Date(now - 2 * DAY));
  B = await emitted(new Date(now - 2 * DAY));
  // a row of A's account under another tenant: never visible (B1 / §16.2)
  const X = await emitted(new Date(now - 2 * DAY));
  otherTenantInvoiceId = X.invoiceId;
  // another period too: (account_id, period) is unique for monthly invoices
  await b.db.update(schema.invoices).set({ tenantId: "otro", accountId: A.accountId, period: "2001-01" }).where(eq(schema.invoices.id, X.invoiceId));
}, 120_000);

afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("portal status of an invoice (pure mapper)", () => {
  it("pendiente / vencida / pagada / acreditada from status, stored balance and the Panamá dates", () => {
    expect(portalInvoiceStatus("emitida", "484.18", "2026-11-12", "2026-11-12")).toBe("pendiente"); // the due day itself
    expect(portalInvoiceStatus("emitida", "484.18", "2026-11-12", "2026-11-13")).toBe("vencida");
    expect(portalInvoiceStatus("emitida", "0.00", "2026-11-12", "2026-11-20")).toBe("pagada");
    expect(portalInvoiceStatus("pagada", "0.00", "2026-11-12", "2026-11-20")).toBe("pagada");
    expect(portalInvoiceStatus("acreditada", "0.00", "2026-11-12", "2026-11-20")).toBe("acreditada");
  });
});

describe("isolation (D3/D4, §16.2 MUST)", () => {
  it("A sees only A's invoices of this tenant; B's ids and the other tenant's row answer 404", async () => {
    const r = await http().get("/api/v1/portal/invoices").set(asCustomer(A.accountId)).expect(200);
    const ids = (r.body.invoices as { id: string }[]).map((i) => i.id);
    expect(ids).toEqual([A.invoiceId]);
    expect(ids).not.toContain(B.invoiceId);
    expect(ids).not.toContain(otherTenantInvoiceId);
    const [inv] = r.body.invoices;
    const [row] = await b.db.select().from(schema.invoices).where(eq(schema.invoices.id, A.invoiceId));
    expect(inv).toMatchObject({
      number: row?.number,
      fiscalNumber: row?.fiscalNumber,
      kind: row?.kind,
      status: "pendiente",
      testDocument: true,
      total: { amount: row?.total, currency: "USD" },
      balance: { amount: row?.balance, currency: "USD" },
    });
    expect(inv.fiscalNumber).toMatch(/^\d{10}$/);
    expect(inv.cufe).toMatch(/^FE-SIM-/);
    expect(inv.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(inv.payUrl).toContain(`/factura/${A.invoiceId}?token=${row?.publicToken}`);
    expect(r.body.creditNotes).toEqual([]);
    // no staff-only data in the portal answer
    expect(JSON.stringify(r.body)).not.toMatch(/dunning|pacAttempts|nextChargeAt|accountId/);

    const notFound = await http().get(`/api/v1/portal/invoices/${B.invoiceId}/pdf`).set(asCustomer(A.accountId)).expect(404);
    expect(notFound.body).toMatchObject({ status: 404, detail: "No encontramos esta factura." });
    await http().get(`/api/v1/portal/invoices/${otherTenantInvoiceId}/pdf`).set(asCustomer(A.accountId)).expect(404);
    await http().get(`/api/v1/portal/invoices/${A.invoiceId}/pdf`).set(asCustomer(B.accountId)).expect(404);
    await http().get(`/api/v1/portal/credit-notes/${uuidv7()}/pdf`).set(asCustomer(A.accountId)).expect(404);
    const b2 = await http().get("/api/v1/portal/invoices").set(asCustomer(B.accountId)).expect(200);
    expect((b2.body.invoices as { id: string }[]).map((i) => i.id)).toEqual([B.invoiceId]);
  });

  it("staff, a cliente without account, staff+cliente and an ERP client are refused with 403 solo_clientes", async () => {
    const refused: { name: string; headers: Record<string, string> }[] = [
      { name: "dev admin (no header)", headers: {} },
      { name: "cliente without accountId", headers: as({ sub: "test-sin-cuenta", roles: ["cliente"], clientId: "portal" }) },
      { name: "admin+cliente+accountId", headers: as({ sub: "test-admin-cliente", roles: ["admin", "cliente"], accountId: A.accountId, clientId: "portal" }) },
      { name: "contador+cliente+accountId", headers: as({ sub: "test-contador-cliente", roles: ["contador", "cliente"], accountId: A.accountId }) },
      { name: "clientId erp", headers: as({ ...portalUser(A.accountId), clientId: "erp" }) },
    ];
    for (const who of refused) {
      for (const [method, path] of [
        ["get", "/api/v1/portal/invoices"],
        ["get", "/api/v1/portal/billing"],
        ["get", `/api/v1/portal/invoices/${A.invoiceId}/pdf`],
        ["post", "/api/v1/portal/payment-setups"],
      ] as const) {
        const res = await http()[method](path).set(who.headers).send(method === "post" ? {} : undefined);
        expect(res.status, `${who.name} ${method} ${path}`).toBe(403);
        expect(res.body.errors?.[0]?.code, who.name).toBe("solo_clientes");
      }
    }
  });
});

describe("customer statuses, PDFs and billing (F3)", () => {
  it("PDF stream as an attachment named after the number, recorded as a factura descarga by the portal user", async () => {
    const [row] = await b.db.select().from(schema.invoices).where(eq(schema.invoices.id, A.invoiceId));
    const res = await http().get(`/api/v1/portal/invoices/${A.invoiceId}/pdf`).set(asCustomer(A.accountId)).buffer(true).parse(binary).expect(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="${row?.number}.pdf"`);
    expect((res.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
    const rows = await eventually(() => consultas(A.accountId, (p) => p["resource"] === "factura" && p["action"] === "descarga"), 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      resourceId: A.invoiceId,
      resourceLabel: row?.number,
      actor: { kind: "cliente", sub: portalUser(A.accountId).sub, app: "portal", name: "TEST Cliente Portal" },
    });
    // the list read of the previous test was recorded once (resource facturas, portal)
    const lists = await eventually(() => consultas(A.accountId, (p) => p["resource"] === "facturas" && (p["actor"] as { kind: string }).kind === "cliente"), 1);
    expect(lists).toHaveLength(1);
  });

  it("vencida after the Panamá due date; overdue billing; pagada after a full manual payment (no payUrl)", async () => {
    const V = await emitted(new Date(Date.now() - 40 * DAY));
    const v = await http().get("/api/v1/portal/invoices").set(asCustomer(V.accountId)).expect(200);
    expect(v.body.invoices[0]).toMatchObject({ id: V.invoiceId, status: "vencida" });
    expect(v.body.invoices[0].payUrl).toContain(`/factura/${V.invoiceId}?token=`);
    const vb = await http().get("/api/v1/portal/billing").set(asCustomer(V.accountId)).expect(200);
    expect(vb.body).toMatchObject({ overdue: true, autopay: false, method: null, suspended: false, balanceDue: v.body.invoices[0].balance });

    const P = await emitted(new Date(Date.now() - 2 * DAY));
    const [inv] = await invoicesOf(b.db, P.accountId);
    await http()
      .post(`/api/v1/invoices/${P.invoiceId}/manual-payments`)
      .send({ amount: inv?.total, paidAt: new Date().toISOString(), reference: "TEST-PORTAL-1", channel: "transferencia" })
      .expect(201);
    const p = await http().get("/api/v1/portal/invoices").set(asCustomer(P.accountId)).expect(200);
    expect(p.body.invoices[0]).toMatchObject({ id: P.invoiceId, status: "pagada", balance: { amount: "0.00", currency: "USD" }, payUrl: null });
    const pb = await http().get("/api/v1/portal/billing").set(asCustomer(P.accountId)).expect(200);
    expect(pb.body).toMatchObject({ overdue: false, balanceDue: { amount: "0.00", currency: "USD" } });
  });

  it("billing of A: no method, balance due as stored, open setup link; GET /portal/billing recorded as medio_pago", async () => {
    const [row] = await b.db.select().from(schema.invoices).where(eq(schema.invoices.id, A.invoiceId));
    const r = await http().get("/api/v1/portal/billing").set(asCustomer(A.accountId)).expect(200);
    expect(r.body).toMatchObject({ method: null, autopay: false, overdue: false, suspended: false, balanceDue: { amount: row?.balance, currency: "USD" } });
    expect(r.body.pendingSetup?.url).toContain("/cobro-automatico/");
    const rows = await eventually(() => consultas(A.accountId, (p) => p["resource"] === "medio_pago"), 1);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe("payment-method link (D7, §19 minor 16)", () => {
  it("reuses the open setup; otherwise creates a silent manual one with createdBy = the portal user", async () => {
    const billing = await http().get("/api/v1/portal/billing").set(asCustomer(A.accountId)).expect(200);
    const first = await http().post("/api/v1/portal/payment-setups").set(asCustomer(A.accountId)).send({}).expect(201);
    expect(first.body).toMatchObject({ reused: true, url: billing.body.pendingSetup.url });
    expect(new Date(first.body.expiresAt).getTime()).toBeGreaterThan(Date.now());

    await b.db.update(schema.paymentSetups).set({ status: "expirado" }).where(eq(schema.paymentSetups.accountId, A.accountId));
    const fresh = await http().post("/api/v1/portal/payment-setups").set(asCustomer(A.accountId)).send({}).expect(201);
    expect(fresh.body.reused).toBe(false);
    const setupId = /\/cobro-automatico\/([0-9a-f-]{36})\?token=[0-9a-f]{48}$/.exec(fresh.body.url)?.[1];
    expect(setupId).toBeDefined();
    const [row] = await b.db.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.id, setupId!));
    expect(row).toMatchObject({ accountId: A.accountId, reason: "manual", status: "pendiente", createdBy: portalUser(A.accountId).sub, tenantId: "vijor" });
    const solicitado = await outboxPayloads(b.db, "facturacion.medio_pago.solicitado.v1", since, (p) => p["setupId"] === setupId);
    expect(solicitado).toHaveLength(0);
    const again = await http().post("/api/v1/portal/payment-setups").set(asCustomer(A.accountId)).send({}).expect(201);
    expect(again.body).toMatchObject({ reused: true, url: fresh.body.url });
    await http().post("/api/v1/portal/payment-setups").set(asCustomer(A.accountId)).send({ extra: 1 }).expect(400);
  });

  it("409 cuenta_cancelada when no subscription of the account is in force", async () => {
    await b.db.update(schema.subscriptions).set({ status: "terminada" }).where(eq(schema.subscriptions.accountId, B.accountId));
    const r = await http().post("/api/v1/portal/payment-setups").set(asCustomer(B.accountId)).send({}).expect(409);
    expect(r.body.errors[0]).toMatchObject({ code: "cuenta_cancelada", message: "Tu cuenta ya no tiene servicios activos." });
  });
});

describe("credit notes (§3.2, §19 B2)", () => {
  it("a guarantee credit note on an unpaid invoice carries invoiceBalanceAfter = the stored balance; the portal lists and serves it", async () => {
    const start = new Date(Date.now() - 2 * DAY);
    const C = await emitted(start, { internet: false });
    const cancelAt = new Date(start.getTime() + DAY);
    await b.db.transaction((tx) =>
      b.app.get(TerminationService).onContractCancelled(
        tx,
        { accountId: C.accountId, contractId: C.supportContractId!, kind: "soporte", cancelledAt: cancelAt.toISOString(), effectiveAt: cancelAt.toISOString(), withinGuarantee: true },
        meta(),
      ),
    );
    await b.sweep.run(new Date(cancelAt.getTime() + 60_000), { accountId: C.accountId });
    await b.sweep.run(new Date(cancelAt.getTime() + 120_000), { accountId: C.accountId });
    const [cn] = await b.db.select().from(schema.creditNotes).where(and(eq(schema.creditNotes.accountId, C.accountId), eq(schema.creditNotes.status, "emitida")));
    expect(cn).toBeDefined();
    const [inv] = await b.db.select().from(schema.invoices).where(eq(schema.invoices.id, C.invoiceId));
    const events = await outboxPayloads(b.db, "facturacion.nota_credito.emitida.v1", since, (p) => p["creditNoteId"] === cn?.id);
    expect(events).toHaveLength(1);
    expect(events[0]?.["invoiceBalanceAfter"]).toEqual({ amount: inv?.balance, currency: "USD" });

    const list = await http().get("/api/v1/portal/invoices").set(asCustomer(C.accountId)).expect(200);
    expect(list.body.creditNotes).toEqual([
      { id: cn?.id, number: cn?.number, fiscalNumber: cn?.fiscalNumber ?? null, invoiceNumber: inv?.number, issuedAt: cn?.issuedAt.toISOString(), total: { amount: cn?.total, currency: "USD" } },
    ]);
    const shown = (list.body.invoices as { id: string; status: string }[]).find((i) => i.id === C.invoiceId);
    expect(shown?.status).toBe(inv?.status === "acreditada" ? "acreditada" : inv?.balance === "0.00" ? "pagada" : "pendiente");
    const pdf = await http().get(`/api/v1/portal/credit-notes/${cn!.id}/pdf`).set(asCustomer(C.accountId)).buffer(true).parse(binary).expect(200);
    expect(pdf.headers["content-disposition"]).toBe(`attachment; filename="${cn?.number}.pdf"`);
    await http().get(`/api/v1/portal/credit-notes/${cn!.id}/pdf`).set(asCustomer(A.accountId)).expect(404);
    const recorded = await eventually(() => consultas(C.accountId, (p) => p["resource"] === "nota_credito" && p["action"] === "descarga"), 1);
    expect(recorded).toHaveLength(1);
  });
});

describe("staff access log (D15, §5.3)", () => {
  it("GET /invoices?accountId= twice → one facturacion.consulta.registrada; detail and PDF are recorded; lists without account are not", async () => {
    const staff = (p: Record<string, unknown>) => (p["actor"] as { kind: string }).kind === "staff";
    await http().get(`/api/v1/invoices?accountId=${B.accountId}`).expect(200);
    await http().get(`/api/v1/invoices?accountId=${B.accountId}`).expect(200);
    const lists = await eventually(() => consultas(B.accountId, (p) => staff(p) && p["resource"] === "facturas"), 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(await consultas(B.accountId, (p) => staff(p) && p["resource"] === "facturas")).toHaveLength(1);
    expect(lists[0]).toMatchObject({ action: "consulta", actor: { kind: "staff", sub: "dev", app: "api" } });

    const [row] = await b.db.select().from(schema.invoices).where(eq(schema.invoices.id, B.invoiceId));
    await http().get(`/api/v1/invoices/${B.invoiceId}`).expect(200);
    const detail = await eventually(() => consultas(B.accountId, (p) => staff(p) && p["resource"] === "factura" && p["action"] === "consulta"), 1);
    expect(detail[0]).toMatchObject({ resourceId: B.invoiceId, resourceLabel: row?.number });
    await http().get(`/api/v1/invoices/${B.invoiceId}/pdf`).buffer(true).parse(binary).expect(200);
    const pdf = await eventually(() => consultas(B.accountId, (p) => staff(p) && p["resource"] === "factura" && p["action"] === "descarga"), 1);
    expect(pdf[0]).toMatchObject({ resourceId: B.invoiceId, resourceLabel: row?.number });

    await http().get(`/api/v1/credit-notes?accountId=${B.accountId}`).expect(200);
    await http().get(`/api/v1/sla-breaches?accountId=${B.accountId}`).expect(200);
    await http().get(`/api/v1/accounts/${B.accountId}/billing`).expect(200);
    const sla = await eventually(() => consultas(B.accountId, (p) => staff(p) && p["resource"] === "sla"), 1);
    expect(sla).toHaveLength(1);

    const before = (await outboxPayloads(b.db, CONSULTA, since)).length;
    await http().get("/api/v1/invoices?limit=5").expect(200);
    await http().get("/api/v1/credit-notes").expect(200);
    await new Promise((r) => setTimeout(r, 500));
    expect((await outboxPayloads(b.db, CONSULTA, since)).length).toBe(before);
  });
});

describe("billing fixture with an existing account (§5.3)", () => {
  it("reuses the account id, holds it, and a second call returns the same subscription and invoice", async () => {
    const accountId = uuidv7();
    accounts.push(accountId);
    const first = await http().post("/api/v1/dev/fixtures/billing").send({ company: "TEST Fact portal fixture", accountId }).expect(201);
    expect(first.body).toMatchObject({ accountId, invoiceStatus: "emitida" });
    expect(await b.app.get(SettingsService).isHeld(b.db, accountId)).toBe(true);
    const second = await http().post("/api/v1/dev/fixtures/billing").send({ company: "TEST Fact portal fixture", accountId }).expect(201);
    expect(second.body).toMatchObject({ accountId, subscriptionId: first.body.subscriptionId, invoiceId: first.body.invoiceId });
    const portal = await http().get("/api/v1/portal/invoices").set(asCustomer(accountId)).expect(200);
    expect((portal.body.invoices as { id: string }[]).map((i) => i.id)).toEqual([first.body.invoiceId]);
    await http().post("/api/v1/dev/fixtures/billing").send({ company: "TEST Fact portal fixture", accountId: "no-uuid" }).expect(400);
  });
});
