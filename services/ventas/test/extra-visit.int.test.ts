import "reflect-metadata";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, EventBus, type Logger, PdfService, StorageService, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { CatalogRmService } from "../src/application/catalog-rm.service.js";
import { type ExtraVisitRequest, QuotesService } from "../src/application/quotes.service.js";
import { extraVisitAcceptBy } from "../src/domain/quote.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * A1 (D10) — the ventas side of the extra-visit loop against the dev stack: mesa's `visita_extra.requerida` → automatic
 * one-time quote priced from the signed snapshot → sent → accepted / rejected / voided / expired. The consumer method is
 * called directly inside `db.transaction` (the running ventas must be stopped: shared database and outbox).
 */
process.env["SERVICE_NAME"] ??= "ventas";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["THROTTLE_LIMIT"] = "1000";
process.env["EXTRA_VISIT_ACCEPT_LEAD_MIN"] = "120";
delete process.env["TURNSTILE_SECRET"];
process.env["DATABASE_URL"] ??= "postgresql://ventas:ventas_dev_password@localhost:5432/vijor_ventas";
process.env["NATS_URL"] ??= "nats://localhost:4222";
if (!process.env["S3_ACCESS_KEY"]) {
  try {
    for (const line of readFileSync(fileURLToPath(new URL("../../../.env", import.meta.url)), "utf8").split("\n")) {
      const m = /^(S3_ACCESS_KEY|S3_SECRET_KEY)=(.+)$/.exec(line.trim());
      if (m) process.env[m[1]!] = m[2]!;
    }
  } catch {
    /* CI provides them */
  }
}

let app: INestApplication;
let db: Database<typeof schema>;
let quotes: QuotesService;
const startedAt = new Date();
const NAME = "TEST Cliente Visita Extra";
let addonSnap: (typeof schema.addonRm.$inferSelect)[] = [];

const accountId = uuidv7();
const accountNoTerms = uuidv7();
const clientesContractId = uuidv7();
const ticketId = uuidv7();
const meta = { correlationId: uuidv7(), causationId: uuidv7() };
const silent = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn(), child: vi.fn() }) as unknown as Logger & { warn: ReturnType<typeof vi.fn> };

const accountDraft = {
  company: "Visita Extra, S.A.",
  ruc: "155700000-1-2020",
  dv: "45",
  legalRepresentative: "Luis Gómez",
  billingEmail: "pagos@visitaextra.com.pa",
  whatsapp: "6112-4243",
  contacts: [{ name: "Luis Gómez", role: "Contacto principal", email: "pagos@visitaextra.com.pa", portalAccess: true }],
  sites: [{ name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }],
};

async function setVisitAddon(price: string, billing: "mensual" | "unico") {
  await db.transaction(async (tx) => {
    await app.get(CatalogRmService).applyAddon(tx, { addonCode: "visita_adicional", name: "Visita adicional en sitio", price: { amount: price, currency: "USD" }, active: true, billing });
  });
}

/** A TEST lead of an account with a signed contract (optionally with the A1 price snapshot). */
async function seedAccount(acc: string, label: string, withTerms: boolean) {
  const leadId = uuidv7();
  await db.insert(schema.leads).values({ id: leadId, source: "manual", channel: "manual", stage: "ganado", contactName: `${NAME} ${label}`, company: "Visita Extra, S.A.", phone: "+50761124243", email: "luis@visitaextra.com.pa", need: "soporte", consent: true, accountId: acc });
  const quoteId = uuidv7();
  await db.insert(schema.quotes).values({
    id: quoteId,
    leadId,
    number: `COT-TEST-${label}-${Date.now()}`,
    status: "aceptada",
    request: { supportPlanCode: "negocio" },
    lines: [],
    subtotal: "375.00",
    discount: "0.00",
    itbms: "26.25",
    total: "401.25",
    monthlyTotal: "401.25",
    validUntil: new Date(Date.now() + 86400000),
    token: "f".repeat(48),
  });
  await db.insert(schema.contracts).values({
    id: uuidv7(),
    quoteId,
    leadId,
    number: `CON-TEST-${label}-${Date.now()}`,
    status: "firmado",
    planCode: "negocio",
    planName: "Negocio",
    users: 15,
    visitsIncluded: 1,
    monthlyTotal: "401.25",
    accountDraft,
    token: "e".repeat(48),
    signedAt: new Date(),
    templateVersion: withTerms ? "2026-11-A1" : null,
    priceTerms: withTerms ? { pricedAt: new Date().toISOString(), currency: "USD", itbmsRate: "0.07", extraVisitPrice: "40.00" } : null,
  });
  return leadId;
}

/** Fixed at load time: every call for the same visit carries the same scheduledAt (as mesa re-emits it). */
const BASE = Date.now();
const payload = (visitId: string, acc = accountId, inDays = 2) => ({
  accountId: acc,
  contractId: clientesContractId,
  period: "2026-11",
  visitsUsed: 2,
  visitsIncluded: 1,
  ticketId,
  visitId,
  scheduledAt: new Date(BASE + inDays * 86400000).toISOString(),
  ticketNumber: "TK-2026-9001",
});

const http = () => request(app.getHttpServer());
const outboxBy = (subject: string, key: string, value: string) =>
  db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), sql`${outbox.envelope}->'payload'->>${key} = ${value}`));
const payloadOf = <T = Record<string, unknown>>(row: { envelope: unknown }) => (row.envelope as { payload: T }).payload;
const quoteOfVisit = (visitId: string) => db.query.quotes.findFirst({ where: eq(schema.quotes.visitId, visitId) });

async function quoteFor(visitId: string, now = new Date()) {
  await db.transaction((tx) => quotes.fromExtraVisit(tx, payload(visitId), meta, silent(), now));
  const q = await quoteOfVisit(visitId);
  return q!;
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule, VENTAS_TRUST_PROXY } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false, trustProxy: VENTAS_TRUST_PROXY });
  db = app.get<Database<typeof schema>>(DB);
  quotes = app.get(QuotesService);
  // no Gotenberg or S3 needed (CI has neither): same stubs as services.int.test.ts
  const stored = new Map<string, Buffer>();
  app.get(PdfService).fromHtml = (html: string) => Promise.resolve(Buffer.from(`%PDF-fake ${html.length}`));
  const storage = app.get(StorageService);
  storage.put = (_bucket: string, key: string, body: Buffer) => {
    stored.set(key, body);
    return Promise.resolve(undefined as never);
  };
  storage.get = (_bucket: string, key: string) => Promise.resolve(stored.get(key)!);
  addonSnap = await db.select().from(schema.addonRm).where(eq(schema.addonRm.code, "visita_adicional"));
  await setVisitAddon("40.00", "unico");
  await seedAccount(accountId, "A", true);
  await seedAccount(accountNoTerms, "B", false);
});

afterAll(async () => {
  const testLeads = await db.select({ id: schema.leads.id }).from(schema.leads).where(like(schema.leads.contactName, `${NAME}%`));
  const ids = testLeads.map((l) => l.id);
  if (ids.length > 0) {
    await db.delete(schema.contracts).where(inArray(schema.contracts.leadId, ids));
    await db.delete(schema.quotes).where(inArray(schema.quotes.leadId, ids));
    await db.delete(schema.leads).where(inArray(schema.leads.id, ids));
  }
  await db.transaction(async (tx) => {
    await tx.delete(schema.addonRm).where(eq(schema.addonRm.code, "visita_adicional"));
    if (addonSnap.length) await tx.insert(schema.addonRm).values(addonSnap);
  });
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, startedAt)));
  await app.close();
});

describe("extra-visit quotes (A1, D10)", () => {
  const v1 = uuidv7();
  const v2 = uuidv7();
  const v3 = uuidv7();
  const v4 = uuidv7();

  it("X1 a billable extra visit becomes a sent one-time quote priced from the signed snapshot", async () => {
    const now = new Date();
    const q = await quoteFor(v1, now);
    expect(q).toMatchObject({ kind: "visita_extra", visitId: v1, status: "enviada", total: "42.80", monthlyTotal: "0.00", subtotal: "40.00", itbms: "2.80" });
    expect(q.validUntil.toISOString()).toBe(extraVisitAcceptBy(new Date(payload(v1).scheduledAt), now, 120).toISOString());
    expect((q.lines as { description: string; recurring: boolean }[])[0]).toMatchObject({ recurring: false });
    expect((q.lines as { description: string }[])[0]!.description).toMatch(/^Visita adicional en sitio — ticket TK-2026-9001, /);
    expect((q.request as ExtraVisitRequest).priceSource).toBe("contrato");
    expect(q.priceTerms).toMatchObject({ extraVisitPrice: "40.00", itbmsRate: "0.07" });
    expect(q.pdfKey).toMatch(/^quotes\//);
    const rows = await outboxBy("ventas.cotizacion.enviada.v1", "quoteId", q.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.correlationId).toBe(meta.correlationId);
    expect(rows[0]!.causationId).toBe(meta.causationId);
    expect(payloadOf(rows[0]!)).toMatchObject({
      kind: "visita_extra",
      extraVisit: { accountId, ticketId, ticketNumber: "TK-2026-9001", visitId: v1, visitsIncluded: 1, unitPrice: { amount: "40.00", currency: "USD" } },
      validUntil: q.validUntil.toISOString(),
      monthlyTotal: { amount: "0.00" },
      total: { amount: "42.80" },
      contact: { name: "Luis Gómez", phone: "+50761124243", email: "pagos@visitaextra.com.pa" },
      company: "Visita Extra, S.A.",
    });
    const pub = await http().get(`/api/v1/quotes/${q.id}/public?token=${q.token}`).expect(200);
    expect(pub.body).toMatchObject({ kind: "visita_extra", status: "enviada", company: "Visita Extra, S.A.", contactName: "Luis Gómez", monthlyTotal: "0.00", contract: null });
    expect(pub.body.extraVisit).toEqual({ ticketNumber: "TK-2026-9001", scheduledAt: payload(v1).scheduledAt, visitsIncluded: 1, acceptBy: q.validUntil.toISOString() });
  });

  it("X2 the same visit again → no new quote and no new event", async () => {
    await db.transaction((tx) => quotes.fromExtraVisit(tx, payload(v1), meta, silent()));
    expect(await db.select().from(schema.quotes).where(eq(schema.quotes.visitId, v1))).toHaveLength(1);
    expect(await outboxBy("ventas.cotizacion.enviada.v1", "quoteId", (await quoteOfVisit(v1))!.id)).toHaveLength(1);
  });

  it("X3 an account without a ventas lead → nothing, with a warning", async () => {
    const log = silent();
    const visitId = uuidv7();
    await db.transaction((tx) => quotes.fromExtraVisit(tx, payload(visitId, uuidv7()), meta, log));
    expect(await quoteOfVisit(visitId)).toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
  });

  it("X4 a contract without a snapshot and a monthly catalogue add-on → never quoted as a monthly line", async () => {
    await setVisitAddon("40.00", "mensual");
    const log = silent();
    const visitId = uuidv7();
    await db.transaction((tx) => quotes.fromExtraVisit(tx, payload(visitId, accountNoTerms), meta, log));
    expect(await quoteOfVisit(visitId)).toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
    // with the one-time catalogue add-on it is quoted from the catalogue
    await setVisitAddon("45.00", "unico");
    const v = uuidv7();
    await db.transaction((tx) => quotes.fromExtraVisit(tx, payload(v, accountNoTerms), meta, silent()));
    const q = await quoteOfVisit(v);
    expect(q).toMatchObject({ total: "48.15" });
    expect((q!.request as ExtraVisitRequest).priceSource).toBe("catalogo");
    // §17 H9: the catalogue-sourced quote also carries the price the customer is offered
    const sent = await outboxBy("ventas.cotizacion.enviada.v1", "quoteId", q!.id);
    expect(sent).toHaveLength(1);
    expect(payloadOf<{ extraVisit: { unitPrice?: unknown } }>(sent[0]!).extraVisit.unitPrice).toEqual({ amount: "45.00", currency: "USD" });
    expect(q!.priceTerms).toMatchObject({ extraVisitPrice: "45.00" });
    await http().post(`/api/v1/quotes/${q!.id}/public/accept-extra-visit?token=${q!.token}`).send({ consent: true }).expect(200);
    const accepted = await outboxBy("ventas.cotizacion.aceptada.v1", "quoteId", q!.id);
    expect(accepted).toHaveLength(1);
    expect(payloadOf(accepted[0]!)).toMatchObject({ kind: "visita_extra", accountId: accountNoTerms, total: { amount: "48.15" }, extraVisit: { visitId: v, unitPrice: { amount: "45.00", currency: "USD" } } });
  });

  it("X5 the signed snapshot wins over the catalogue", async () => {
    await setVisitAddon("45.00", "unico");
    const q = await quoteFor(v2);
    expect(q.subtotal).toBe("40.00");
    expect((q.request as ExtraVisitRequest).priceSource).toBe("contrato");
    await setVisitAddon("40.00", "unico");
  });

  it("X6 accept on the public page → aceptada and ventas.cotizacion.aceptada with the ticket correlation; idempotent; no reject, no plan accept", async () => {
    const q = (await quoteOfVisit(v1))!;
    const ok = await http().post(`/api/v1/quotes/${q.id}/public/accept-extra-visit?token=${q.token}`).set("x-forwarded-for", "203.0.113.9").send({ consent: true }).expect(200);
    expect(ok.body).toEqual({ status: "aceptada", alreadyAnswered: false });
    const rows = await outboxBy("ventas.cotizacion.aceptada.v1", "quoteId", q.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.correlationId).toBe(meta.correlationId);
    expect(payloadOf(rows[0]!)).toMatchObject({ kind: "visita_extra", accountId, total: { amount: "42.80" }, extraVisit: { visitId: v1, ticketId, unitPrice: { amount: "40.00", currency: "USD" } } });
    expect((await quoteOfVisit(v1))!.acceptedFrom).toMatchObject({ ip: "203.0.113.9" });
    const again = await http().post(`/api/v1/quotes/${q.id}/public/accept-extra-visit?token=${q.token}`).send({ consent: true }).expect(200);
    expect(again.body).toEqual({ status: "aceptada", alreadyAnswered: true });
    expect(await outboxBy("ventas.cotizacion.aceptada.v1", "quoteId", q.id)).toHaveLength(1);
    const rej = await http().post(`/api/v1/quotes/${q.id}/public/reject-extra-visit?token=${q.token}`).send({}).expect(409);
    expect(rej.body.errors[0]).toEqual({ path: "quote", message: "Ya aceptaste esta visita. Si ya no la necesitas, escríbenos por WhatsApp." });
    const plan = await http()
      .post(`/api/v1/quotes/${q.id}/public/accept?token=${q.token}`)
      .send({ company: "Visita Extra, S.A.", ruc: "155700000-1-2020", dv: "45", legalRepresentative: "Luis Gómez", billingEmail: "pagos@visitaextra.com.pa", whatsapp: "61124243", sites: [{ name: "Sede", address: "Calle 50, San Francisco" }], consent: true })
      .expect(409);
    expect(plan.body.errors[0]).toEqual({ path: "quote", message: "Esta cotización se acepta con el botón «Aceptar la visita adicional»." });
  });

  it("X7 reject with a reason → rechazada and ventas.visita_extra.rechazada; accept afterwards → 409", async () => {
    const q = (await quoteOfVisit(v2))!;
    const res = await http().post(`/api/v1/quotes/${q.id}/public/reject-extra-visit?token=${q.token}`).send({ reason: "Ya lo resolvimos" }).expect(200);
    expect(res.body).toEqual({ status: "rechazada", alreadyAnswered: false });
    const rows = await outboxBy("ventas.visita_extra.rechazada.v1", "quoteId", q.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.correlationId).toBe(meta.correlationId);
    expect(payloadOf(rows[0]!)).toMatchObject({ number: q.number, accountId, ticketId, visitId: v2, reason: "Ya lo resolvimos" });
    const again = await http().post(`/api/v1/quotes/${q.id}/public/reject-extra-visit?token=${q.token}`).send({}).expect(200);
    expect(again.body.alreadyAnswered).toBe(true);
    const acc = await http().post(`/api/v1/quotes/${q.id}/public/accept-extra-visit?token=${q.token}`).send({ consent: true }).expect(409);
    expect(acc.body.errors[0].message).toBe("Nos dijiste que no necesitas esta visita. Si cambiaste de idea, escríbenos por WhatsApp y la agendamos de nuevo.");
    const pub = await http().get(`/api/v1/quotes/${q.id}/public?token=${q.token}`).expect(200);
    expect(pub.body.status).toBe("rechazada");
  });

  it("X8 mesa voids a visit → anulada; the customer cannot accept; a rejected quote stays rechazada", async () => {
    const q = await quoteFor(v3);
    await db.transaction((tx) => quotes.voidExtraVisit(tx, { visitId: v3, accountId, scheduledAt: payload(v3).scheduledAt, reason: "sin_aceptar", at: new Date().toISOString() }, meta, silent()));
    const voided = (await quoteOfVisit(v3))!;
    expect(voided).toMatchObject({ status: "anulada", voidReason: "sin_aceptar" });
    expect(voided.voidedAt).not.toBeNull();
    const acc = await http().post(`/api/v1/quotes/${q.id}/public/accept-extra-visit?token=${q.token}`).send({ consent: true }).expect(409);
    expect(acc.body.errors[0].message).toBe("Esta visita se canceló, así que la cotización ya no aplica.");
    const rej = await http().post(`/api/v1/quotes/${q.id}/public/reject-extra-visit?token=${q.token}`).send({}).expect(409);
    expect(rej.body.errors[0].message).toBe("Esta visita se canceló, así que la cotización ya no aplica.");
    await db.transaction((tx) => quotes.voidExtraVisit(tx, { visitId: v2, accountId, scheduledAt: payload(v2).scheduledAt, reason: "cancelada", at: new Date().toISOString() }, meta, silent()));
    expect((await quoteOfVisit(v2))!.status).toBe("rechazada");
    // an unknown visit is a no-op
    await db.transaction((tx) => quotes.voidExtraVisit(tx, { visitId: uuidv7(), accountId, scheduledAt: payload(v2).scheduledAt, reason: "no_show", at: new Date().toISOString() }, meta, silent()));
  });

  it("X9 past the deadline both answers are refused", async () => {
    const q = await quoteFor(v4);
    await db.update(schema.quotes).set({ validUntil: new Date(Date.now() - 60_000) }).where(eq(schema.quotes.id, q.id));
    const expired = "Ya pasó el plazo para aceptar esta visita. Si todavía la necesitas, escríbenos por WhatsApp y la agendamos de nuevo.";
    const a = await http().post(`/api/v1/quotes/${q.id}/public/accept-extra-visit?token=${q.token}`).send({ consent: true }).expect(409);
    expect(a.body.errors[0].message).toBe(expired);
    const r = await http().post(`/api/v1/quotes/${q.id}/public/reject-extra-visit?token=${q.token}`).send({}).expect(409);
    expect(r.body.errors[0].message).toBe(expired);
    const pub = await http().get(`/api/v1/quotes/${q.id}/public?token=${q.token}`).expect(200);
    expect(pub.body.status).toBe("vencida");
  });

  it("refuses a plan quote on the extra-visit answers and validates the bodies", async () => {
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.accountId, accountId) });
    const planQuote = await db.query.quotes.findFirst({ where: and(eq(schema.quotes.leadId, lead!.id), eq(schema.quotes.kind, "plan")) });
    const res = await http().post(`/api/v1/quotes/${planQuote!.id}/public/accept-extra-visit?token=${planQuote!.token}`).send({ consent: true }).expect(409);
    expect(res.body.errors[0].message).toBe("Esta cotización se acepta con los datos de tu empresa.");
    const q = (await quoteOfVisit(v4))!;
    await http().post(`/api/v1/quotes/${q.id}/public/accept-extra-visit?token=${q.token}`).send({ consent: false }).expect(400);
    await http().post(`/api/v1/quotes/${q.id}/public/reject-extra-visit?token=${q.token}`).send({ extra: 1 }).expect(400);
    await http().post(`/api/v1/quotes/${q.id}/public/accept-extra-visit?token=${"0".repeat(48)}`).send({ consent: true }).expect(404);
  });

  it("X10 the ERP lists extra-visit quotes by kind and visit", async () => {
    const res = await http().get(`/api/v1/quotes?kind=visita_extra&visitId=${v1}`).expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ kind: "visita_extra", visitId: v1 });
    await http().get("/api/v1/quotes?kind=otra").expect(400);
  });

  it("X11 the consumer subscribes to mesa.visita_extra.requerida.v1 and mesa.visita_extra.anulada.v1", () => {
    const subjects = app.get(EventBus).subjects;
    expect(subjects).toContain("mesa.visita_extra.requerida.v1");
    expect(subjects).toContain("mesa.visita_extra.anulada.v1");
  });
});
