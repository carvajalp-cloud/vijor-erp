import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, DEV_USER_HEADER, encodeDevUser, PdfService, StorageService, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, notExists } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ServiceCatalogRmService } from "../src/application/service-catalog-rm.service.js";
import { siteSignatureHeader } from "../src/domain/site-lead.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * A4 (Phase 9) end to end against the test database: the catalogue read model fed as catalogo publishes it → the
 * 2027 services proposal (seller never sees cost or carrier) → auto-approval vs. Pablo's approval → send by WhatsApp
 * (quote + public link with both blocks + `ventas.cotizacion.enviada` with services and channel) → PDF. Gotenberg and
 * Garage are replaced in memory. Stop the running ventas before this suite (shared database and outbox).
 */
process.env["SERVICE_NAME"] ??= "ventas";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["THROTTLE_LIMIT"] = "1000";
delete process.env["TURNSTILE_SECRET"];
process.env["DATABASE_URL"] ??= "postgresql://ventas:ventas_dev_password@localhost:5432/vijor_ventas";
process.env["NATS_URL"] ??= "nats://localhost:4222";
process.env["S3_ENDPOINT"] ??= "http://localhost:3900";
process.env["GOTENBERG_URL"] ??= "http://localhost:3005";
const SITE_SECRET = "s".repeat(48);
process.env["SITE_LEADS_HMAC_SECRET"] = SITE_SECRET;

let app: INestApplication;
let db: Database<typeof schema>;
const startedAt = new Date();
const stamp = Date.now().toString(36);
const stored = new Map<string, Buffer>();
const rendered: string[] = [];
const CARRIER = `test_op_${stamp}`;
const CARRIER_NAME = `TEST Operador ${stamp}`;

const VENDEDORA = encodeDevUser({ sub: `test-vendedora-${stamp}`, name: "TEST Vendedora", roles: ["ventas"] });
const ADMIN = encodeDevUser({ sub: `test-admin-${stamp}`, name: "TEST Pablo", roles: ["admin"] });
const asVendedora = { [DEV_USER_HEADER]: VENDEDORA };
const asAdmin = { [DEV_USER_HEADER]: ADMIN };
const http = () => request(app.getHttpServer());

const SERVICES = [
  ["vigilado", "sede", "mrc", "lista", "25.00", "1.00", {}],
  ["respaldo", "sede", "mrc", "lista", "20.00", "0.00", {}],
  ["seguridad", "sede", "mrc", "lista", "35.00", "8.25", {}],
  ["asistente_365", "usuario", "mrc", "lista", "7.00", "3.00", {}],
  ["wifi_resenas", "local", "mrc", "lista", "39.00", "1.00", {}],
  ["internet_vijor", "enlace", "mrc", "costo_mas_margen", "0.00", "0.00", { INTERNET_MIN_MARKUP: "0.35" }],
  ["instalacion", "sede", "nrc", "lista", "125.00", "171.93", { INSTALLATION_FLOOR: "111.00", GATEWAY_COST: "121.93", INSTALLER_COST: "50.00", EARLY_CANCELLATION_FEE: "150.00" }],
] as const;

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule, VENTAS_TRUST_PROXY } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false, trustProxy: VENTAS_TRUST_PROXY });
  db = app.get<Database<typeof schema>>(DB);
  const pdf = app.get(PdfService);
  pdf.fromHtml = (html: string) => {
    rendered.push(html);
    return Promise.resolve(Buffer.from(`%PDF-fake ${html.length}`));
  };
  const storage = app.get(StorageService);
  storage.put = (_bucket: string, key: string, body: Buffer) => {
    stored.set(key, body);
    return Promise.resolve(undefined as never);
  };
  storage.get = (_bucket: string, key: string) => Promise.resolve(stored.get(key)!);
  // the catalogue as catalogo publishes it (catalogo.servicio.actualizado / catalogo.operador.actualizado)
  const rm = app.get(ServiceCatalogRmService);
  await db.transaction(async (tx) => {
    for (const [code, unit, chargeType, pricing, price, internalCost, params] of SERVICES) {
      await rm.applyService(tx, { serviceCode: code, name: `Nombre ${code}`, summary: `Resumen ${code}.`, unit, chargeType, pricing, price: { amount: price, currency: "USD" }, internalCost: { amount: internalCost, currency: "USD" }, minQty: 1, params, sort: 0, active: true, itbmsRate: "0.07", effectiveFrom: "2026-01-01T00:00:00.000Z" } as never);
    }
    await rm.applyCarrier(tx, { carrierCode: CARRIER, name: CARRIER_NAME, resaleAgreementInForce: true, agreementRef: "TEST", expiresOn: null, active: true });
    await rm.applyCarrier(tx, { carrierCode: `${CARRIER}_sin`, name: `${CARRIER_NAME} sin convenio`, resaleAgreementInForce: false, agreementRef: null, expiresOn: null, active: true });
  });
});

afterAll(async () => {
  const ids = (
    await db
      .select({ id: schema.leads.id })
      .from(schema.leads)
      // leads with contracts belong to sales.int.test.ts (it cleans them in its own order): another file's run order must not matter
      .where(and(like(schema.leads.contactName, "TEST %"), notExists(db.select({ x: schema.contracts.id }).from(schema.contracts).where(eq(schema.contracts.leadId, schema.leads.id)))))
  ).map((l) => l.id);
  if (ids.length > 0) {
    const quoteIds = (await db.select({ id: schema.quotes.id }).from(schema.quotes).where(inArray(schema.quotes.leadId, ids))).map((q) => q.id);
    await db.delete(schema.serviceProposals).where(inArray(schema.serviceProposals.leadId, ids));
    if (quoteIds.length > 0) await db.delete(schema.quotes).where(inArray(schema.quotes.id, quoteIds));
    await db.delete(schema.leadEvents).where(inArray(schema.leadEvents.leadId, ids));
    await db.delete(schema.leads).where(inArray(schema.leads.id, ids));
  }
  await db.delete(schema.carrierRm).where(like(schema.carrierRm.code, `${CARRIER}%`));
  await db.delete(schema.salesTeam).where(like(schema.salesTeam.ownerId, "test-%"));
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, startedAt)));
  await app?.close();
});

describe("A4 · 2027 services proposals", () => {
  let leadId = "";
  const negocio = { preset: "negocio_seguro", sites: 1, users: 8, usesOwnInternet: true };

  it("previews the brief's totals; the salesperson never sees cost, margin or carrier", async () => {
    const lead = await http().post("/api/v1/leads/manual").set(asVendedora).send({ name: `TEST Servicios ${stamp}`, company: `TEST Empresa ${stamp}`, phone: "6112-4242", email: `s.${stamp}@test.vijor` }).expect(201);
    leadId = lead.body.id;
    const r = await http().post("/api/v1/service-proposals/preview").set(asVendedora).send(negocio).expect(201);
    expect(r.body.mrc).toMatchObject({ taxable: "116.00", itbms: "8.12", total: "124.12" });
    expect(r.body.firstPayment.total).toBe("257.87");
    expect(r.body.contractValue12m.total).toBe("1623.19");
    expect(r.body.margin).toBeUndefined();
    const iv = await http()
      .post("/api/v1/service-proposals/preview")
      .set(asVendedora)
      .send({ preset: "vigilado", sites: 1, users: 0, usesOwnInternet: false, internetLinks: [{ site: 1, role: "principal", carrierCode: CARRIER, carrierCost: "35.00" }] })
      .expect(201);
    expect(iv.body.mrc.total).toBe("77.31");
    expect(JSON.stringify(iv.body)).not.toContain(CARRIER_NAME);
    expect(JSON.stringify(iv.body)).not.toContain("lineCost");
    const admin = await http().post("/api/v1/service-proposals/preview").set(asAdmin).send(negocio).expect(201);
    expect(admin.body.margin.mrcCost).toBeDefined();
  });

  it("refuses a carrier without a resale agreement in force and an installation below its floor", async () => {
    const r = await http()
      .post("/api/v1/service-proposals/preview")
      .set(asVendedora)
      .send({ preset: "vigilado", sites: 1, users: 0, usesOwnInternet: false, internetLinks: [{ site: 1, role: "principal", carrierCode: `${CARRIER}_sin`, carrierCost: "35.00" }] })
      .expect(400);
    expect(r.body.errors[0].code).toBe("operador_sin_convenio");
    const floor = await http().post("/api/v1/service-proposals/preview").set(asAdmin).send({ ...negocio, installationPrice: "100.00" }).expect(400);
    expect(floor.body.errors[0].code).toBe("instalacion_bajo_piso");
  });

  it("approves a plain proposal by itself and sends it by WhatsApp: quote, public blocks, event with services and channel", async () => {
    const created = await http().post(`/api/v1/leads/${leadId}/service-proposals`).set(asVendedora).send(negocio).expect(201);
    expect(created.body).toMatchObject({ status: "aprobada", needsApproval: false, mrcTotal: "124.12", nrcTotal: "133.75" });
    expect(created.body.number).toMatch(/^PS-\d{4}-\d{4}$/);
    const sent = await http().post(`/api/v1/service-proposals/${created.body.id}/send`).set(asVendedora).send({ channel: "whatsapp" }).expect(201);
    expect(sent.body).toMatchObject({ status: "enviada", sentChannel: "whatsapp" });
    expect(stored.has(`service-proposals/${created.body.id}/${created.body.number}.pdf`)).toBe(true);
    const html = rendered.at(-1)!;
    expect(html).toContain("Pago mensual (MRC): se cobra cada mes durante el contrato");
    expect(html).toContain("Funciona con tu internet actual");

    const quote = await db.query.quotes.findFirst({ where: eq(schema.quotes.id, sent.body.quoteId) });
    expect(quote).toMatchObject({ status: "enviada", total: "257.87", monthlyTotal: "124.12" });
    const pub = await http().get(`/api/v1/quotes/${quote!.id}/public?token=${quote!.token}`).expect(200);
    expect(pub.body.services).toMatchObject({ firstPayment: "257.87", contractValue: "1623.19", termMonths: 12 });
    expect(pub.body.services.mrc.total).toBe("124.12");

    const events = await db.select().from(outbox).where(and(eq(outbox.type, "ventas.cotizacion.enviada"), gte(outbox.occurredAt, startedAt)));
    const mine = events.map((e) => (e.envelope as { payload: unknown }).payload as { quoteId: string; services?: { proposalNumber: string; mrcTotal: { amount: string } }; channels?: string[] }).find((p) => p.quoteId === quote!.id);
    expect(mine?.services).toMatchObject({ proposalNumber: created.body.number, mrcTotal: { amount: "124.12" } });
    expect(mine?.channels).toEqual(["whatsapp"]);
  });

  it("a discount waits for Pablo: no send before, only an admin approves", async () => {
    const p = await http()
      .post(`/api/v1/leads/${leadId}/service-proposals`)
      .set(asVendedora)
      .send({ ...negocio, discounts: [{ block: "mrc", amount: "6.00", reason: "Cliente referido" }] })
      .expect(201);
    expect(p.body).toMatchObject({ status: "por_aprobar", needsApproval: true });
    await http().post(`/api/v1/service-proposals/${p.body.id}/send`).set(asVendedora).send({ channel: "whatsapp" }).expect(409);
    await http().post(`/api/v1/service-proposals/${p.body.id}/actions`).set(asVendedora).send({ action: "aprobar" }).expect(403);
    const ok = await http().post(`/api/v1/service-proposals/${p.body.id}/actions`).set(asAdmin).send({ action: "aprobar" }).expect(201);
    expect(ok.body).toMatchObject({ status: "aprobada", approvedByName: "TEST Pablo" });
    const pdf = await http().get(`/api/v1/service-proposals/${p.body.id}/pdf`).set(asVendedora).expect(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
  });

  it("an Internet Vijor proposal never shows the carrier outside the contract snapshot", async () => {
    const p = await http()
      .post(`/api/v1/leads/${leadId}/service-proposals`)
      .set(asVendedora)
      .send({ preset: "vigilado", sites: 1, users: 0, usesOwnInternet: false, internetLinks: [{ site: 1, role: "principal", carrierCode: CARRIER, carrierCost: "35.00" }] })
      .expect(201);
    expect(JSON.stringify(p.body)).not.toContain(CARRIER_NAME);
    const sent = await http().post(`/api/v1/service-proposals/${p.body.id}/send`).set(asVendedora).send({ channel: "email" }).expect(201);
    expect(rendered.at(-1)).not.toContain(CARRIER_NAME);
    const quote = await db.query.quotes.findFirst({ where: eq(schema.quotes.id, sent.body.quoteId) });
    expect(JSON.stringify(quote!.lines)).not.toContain(CARRIER_NAME);
    const pub = await http().get(`/api/v1/quotes/${quote!.id}/public?token=${quote!.token}`).expect(200);
    expect(JSON.stringify(pub.body)).not.toContain(CARRIER_NAME);
    // the contract keeps it (concession ASEP No. 500)
    expect(JSON.stringify(quote!.priceTerms)).toContain(CARRIER_NAME);
  });

  it("plan C: the site's self-quote becomes a proposal sent by e-mail at once (no approval, no seller)", async () => {
    const lead = { kind: "cotizacion", name: `TEST Auto ${stamp}`, email: `auto-${stamp}@example.com`, consent: true, selfQuote: { services: ["vigilado", "respaldo"], sites: 1, users: 5, hasSecondLink: true } };
    const raw = JSON.stringify({ lead, client: { ip: "203.0.113.7", userAgent: "vitest" }, turnstile: { verified: true } });
    const res = await http()
      .post("/api/v1/site/leads")
      .set("content-type", "application/json")
      .set("x-vijor-signature", siteSignatureHeader(SITE_SECRET, Math.floor(Date.now() / 1000), raw))
      .set("x-vijor-delivery", crypto.randomUUID())
      .send(raw);
    expect(res.status).toBe(201);
    const proposal = await db.query.serviceProposals.findFirst({ where: eq(schema.serviceProposals.leadId, res.body.id) });
    expect(proposal).toMatchObject({ status: "enviada", sentChannel: "email" });
    const quote = await db.query.quotes.findFirst({ where: eq(schema.quotes.id, proposal!.quoteId!) });
    expect(quote?.status).toBe("enviada");
  });
});
