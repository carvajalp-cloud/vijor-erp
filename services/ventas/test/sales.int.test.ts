import "reflect-metadata";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { INestApplication } from "@nestjs/common";
import { SECURITY_CONTACT_ROLE } from "@vijor/events";
import { DB, type Database, StorageService, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CatalogRmService } from "../src/application/catalog-rm.service.js";
import { sha256 } from "../src/domain/contract.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 2 + A1 end to end against the dev stack (Postgres, NATS, Gotenberg, Garage):
 * catalogue read models → manual lead → quote with its price snapshot → send (PDF) → public acceptance with legal data
 * → contract (template 2026-11-A3, issue hash) → OTP (WhatsApp only by default) → signature with full evidence
 * → signed PDF = presented + evidence page → events for clientes/catalogo/notificaciones.
 * Stop the running ventas before this suite (shared database and outbox).
 */
process.env["SERVICE_NAME"] ??= "ventas";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["THROTTLE_LIMIT"] = "1000";
process.env["SIGN_OTP_CHANNELS"] = "whatsapp";
delete process.env["TURNSTILE_SECRET"];
process.env["DATABASE_URL"] ??= "postgresql://ventas:ventas_dev_password@localhost:5432/vijor_ventas";
process.env["NATS_URL"] ??= "nats://localhost:4222";
// S3 key of the dev stack (garage-init) lives in the repo root .env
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
let storage: StorageService;
/** Unique per run: the dev database is shared with other suites, the demos and the e2e runs (never "TEST %" globally). */
const NAME = `TEST Cliente Fase 2 ${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const startedAt = new Date();

// ── trap T2: the catalogue read models are shared with the running service; snapshot → A1 values → restore ──
const PLAN_CODES = ["negocio", "conecta"];
const ADDON_CODES = ["usuario_adicional", "visita_adicional", "enlace_reventa"];
const PROMO_CODES = ["instalacion_gratis"];
const RULE_CODES = ["combo_internet", "sla_credit"];
let snap: {
  plans: (typeof schema.planRm.$inferSelect)[];
  addons: (typeof schema.addonRm.$inferSelect)[];
  promos: (typeof schema.promoRm.$inferSelect)[];
  rules: (typeof schema.discountRm.$inferSelect)[];
};

const ACCEPT_BODY = {
  company: "Fase Dos, S.A.",
  ruc: "155700000-1-2020",
  dv: "45",
  legalRepresentative: "Ana Pérez",
  billingEmail: "ana@fasedos.com.pa",
  whatsapp: "6112-4242",
  sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }],
  consent: true,
};
const SIGNER = { signerName: "Ana Pérez", signerIdType: "cedula", signerIdNumber: "8-123-4567", signerRole: "Gerente general", accepted: true, authorityDeclared: true, remoteAccessAuthorized: true };

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule, VENTAS_TRUST_PROXY } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false, trustProxy: VENTAS_TRUST_PROXY });
  db = app.get<Database<typeof schema>>(DB);
  storage = app.get(StorageService);
  snap = {
    plans: await db.select().from(schema.planRm).where(inArray(schema.planRm.code, PLAN_CODES)),
    addons: await db.select().from(schema.addonRm).where(inArray(schema.addonRm.code, ADDON_CODES)),
    promos: await db.select().from(schema.promoRm).where(inArray(schema.promoRm.code, PROMO_CODES)),
    rules: await db.select().from(schema.discountRm).where(inArray(schema.discountRm.code, RULE_CODES)),
  };
  const rm = app.get(CatalogRmService);
  await db.transaction(async (tx) => {
    const base = { recommended: false, active: true, itbmsRate: "0.07", effectiveFrom: new Date().toISOString() };
    await rm.applyPlan(tx, { planCode: "negocio", type: "soporte", name: "Negocio", price: { amount: "375.00", currency: "USD" }, maxUsers: 15, visitsIncluded: 1, ...base, recommended: true });
    await rm.applyPlan(tx, { planCode: "conecta", type: "internet", name: "Conecta: gestión de enlace por sede", price: { amount: "79.00", currency: "USD" }, maxUsers: 0, visitsIncluded: 0, ...base });
    await rm.applyAddon(tx, { addonCode: "usuario_adicional", name: "Usuario adicional", price: { amount: "20.00", currency: "USD" }, active: true, billing: "mensual" });
    await rm.applyAddon(tx, { addonCode: "visita_adicional", name: "Visita adicional en sitio", price: { amount: "40.00", currency: "USD" }, active: true, billing: "unico" });
    // A2: the resold link has no list price (pricing cotizado); ventas takes only its code and name
    await rm.applyAddon(tx, { addonCode: "enlace_reventa", name: "Enlace de internet (reventa)", price: { amount: "0.00", currency: "USD" }, active: true, billing: "mensual", pricing: "cotizado" });
    await rm.applyPromo(tx, { promoCode: "instalacion_gratis", kind: "instalacion_gratis", cap: 10, used: 0, startsAt: new Date(Date.now() - 86400000).toISOString(), endsAt: null, active: true, fallbackPrice: { amount: "200.00", currency: "USD" } });
    await rm.applyRule(tx, { ruleCode: "combo_internet", kind: "combo_internet", percent: "10.00", capPercent: null, conditions: {}, active: true });
    await rm.applyRule(tx, { ruleCode: "sla_credit", kind: "sla_credit", percent: "10.00", capPercent: "100.00", conditions: {}, active: true });
  });
});

afterAll(async () => {
  const testLeads = await db.select({ id: schema.leads.id }).from(schema.leads).where(like(schema.leads.contactName, `${NAME}%`)); // this run's leads only
  const ids = testLeads.map((l) => l.id);
  if (ids.length > 0) {
    const cs = await db.select({ id: schema.contracts.id }).from(schema.contracts).where(inArray(schema.contracts.leadId, ids));
    const cids = cs.map((c) => c.id);
    if (cids.length > 0) {
      await db.delete(schema.otpCodes).where(inArray(schema.otpCodes.contractId, cids));
      await db.delete(schema.signatureEvents).where(inArray(schema.signatureEvents.contractId, cids));
      await db.delete(schema.contracts).where(inArray(schema.contracts.id, cids));
    }
    await db.delete(schema.quotes).where(inArray(schema.quotes.leadId, ids));
    await db.delete(schema.leads).where(inArray(schema.leads.id, ids));
  }
  // restore the shared read models exactly as they were
  await db.transaction(async (tx) => {
    await tx.delete(schema.planRm).where(inArray(schema.planRm.code, PLAN_CODES));
    await tx.delete(schema.addonRm).where(inArray(schema.addonRm.code, ADDON_CODES));
    await tx.delete(schema.promoRm).where(inArray(schema.promoRm.code, PROMO_CODES));
    await tx.delete(schema.discountRm).where(inArray(schema.discountRm.code, RULE_CODES));
    if (snap.plans.length) await tx.insert(schema.planRm).values(snap.plans);
    if (snap.addons.length) await tx.insert(schema.addonRm).values(snap.addons);
    if (snap.promos.length) await tx.insert(schema.promoRm).values(snap.promos);
    if (snap.rules.length) await tx.insert(schema.discountRm).values(snap.rules);
  });
  // the run's events never leave this database (the relay is off in tests; the service relays nothing of ours afterwards)
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, startedAt)));
  await app.close();
});

const http = () => request(app.getHttpServer());
const outboxBy = (subject: string, key: string, value: string) =>
  db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), sql`${outbox.envelope}->'payload'->>${key} = ${value}`));
const payloadOf = <T = Record<string, unknown>>(row: { envelope: unknown }) => (row.envelope as { payload: T }).payload;
/** The 60-second resend guard: move the contract's codes back in time so another can be requested. */
const ageOtps = (contractId: string) => db.update(schema.otpCodes).set({ createdAt: sql`created_at - interval '2 minutes'` }).where(eq(schema.otpCodes.contractId, contractId));

async function codeOf(contractId: string, channel: "whatsapp" | "email" = "whatsapp"): Promise<string> {
  await ageOtps(contractId);
  await http().post(`/api/v1/contracts/${contractId}/public/otp?token=${tokens.get(contractId)}`).send({ channel }).expect(201);
  const rows = await outboxBy("ventas.firma.otp_generado.v1", "contractId", contractId);
  rows.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  return payloadOf<{ code: string }>(rows[0]!).code;
}
const tokens = new Map<string, string>();

/** A TEST lead → quote → send → public acceptance; returns the contract. */
async function newContract(label: string, extra: Record<string, unknown> = {}) {
  const lead = await http().post("/api/v1/leads/manual").send({ name: `${NAME} ${label}`, company: "Fase Dos, S.A.", phone: "6112-4242", email: "ana@fasedos.com.pa", need: "combo", users: 18 }).expect(201);
  const q = await http().post(`/api/v1/leads/${lead.body.id}/quotes`).send({ supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"] }).expect(201);
  const sent = await http().post(`/api/v1/quotes/${q.body.id}/send`).expect(201);
  const acc = await http().post(`/api/v1/quotes/${q.body.id}/public/accept?token=${sent.body.token}`).send({ ...ACCEPT_BODY, ...extra }).expect(201);
  tokens.set(acc.body.contractId, acc.body.contractToken);
  return { leadId: lead.body.id as string, quoteId: q.body.id as string, contractId: acc.body.contractId as string, contractToken: acc.body.contractToken as string };
}

describe("pipeline → quote → acceptance → contract → signature", () => {
  let leadId: string;
  let quoteId: string;
  let quoteToken: string;
  let contractId: string;
  let contractToken: string;

  it("creates a manual lead and moves it in the pipeline", async () => {
    const res = await http().post("/api/v1/leads/manual").send({ name: NAME, company: "Fase Dos, S.A.", phone: "6112-4242", email: "ana@fasedos.com.pa", need: "combo", users: 18 }).expect(201);
    leadId = res.body.id;
    const moved = await http().patch(`/api/v1/leads/${leadId}`).send({ stage: "visita", ownerId: "dev" }).expect(200);
    expect(moved.body.stage).toBe("visita");
    expect((await outboxBy("ventas.lead.actualizado.v1", "leadId", leadId)).length).toBeGreaterThanOrEqual(1);
    await http().post(`/api/v1/leads/${leadId}/notes`).send({ text: "Visita hecha, quiere combo" }).expect(201);
  });

  it("prices a quote from the read models with its price snapshot: Negocio + 3 extra users + Conecta with combo and free installation", async () => {
    const preview = await http().post("/api/v1/quotes/preview").send({ supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"] }).expect(201);
    expect(preview.body.monthlyRecurring).toBe("470.50"); // 375 + 60 + 79 − 43.50
    expect(preview.body.discount).toBe("43.50");
    expect(preview.body.promoApplied).toBe("instalacion_gratis");
    const created = await http().post(`/api/v1/leads/${leadId}/quotes`).send({ supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"] }).expect(201);
    quoteId = created.body.id;
    expect(created.body.number).toMatch(/^COT-\d{4}-\d{4}$/);
    expect(created.body.status).toBe("borrador");
    expect(created.body.kind).toBe("plan");
    expect(created.body.priceTerms).toMatchObject({ currency: "USD", itbmsRate: "0.07", extraUserPrice: "20.00", extraVisitPrice: "40.00", comboPercent: "10.00", slaCreditPercent: "10.00", slaCreditCapPercent: "100.00", installationValue: "200.00", installationWaived: true });
    expect(created.body.priceTerms.supportPlan).toEqual({ code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 });
    expect((created.body.lines as { description: string }[]).map((l) => l.description)).toContain("Conecta: gestión de enlace por sede — Sede principal");
  });

  it("sends the quote: PDF in Garage, lead → cotizado, ventas.cotizacion.enviada with the public link", async () => {
    const sent = await http().post(`/api/v1/quotes/${quoteId}/send`).expect(201);
    expect(sent.body.status).toBe("enviada");
    expect(sent.body.pdfKey).toMatch(/^quotes\//);
    quoteToken = sent.body.token;
    const [ev] = await outboxBy("ventas.cotizacion.enviada.v1", "quoteId", quoteId);
    expect(payloadOf(ev!)).toMatchObject({ kind: "plan", monthlyTotal: { amount: "503.44" } });
    const lead = await http().get(`/api/v1/leads/${leadId}`).expect(200);
    expect(lead.body.stage).toBe("cotizado");
    const pub = await http().get(`/api/v1/quotes/${quoteId}/public?token=${quoteToken}`).expect(200);
    expect(pub.body).toMatchObject({ kind: "plan", status: "enviada", monthlyTotal: "503.44", hasPdf: true, extraVisit: null });
    const pdf = await http().get(`/api/v1/quotes/${quoteId}/public/pdf?token=${quoteToken}`).expect(200);
    expect(pdf.headers["content-type"]).toMatch(/application\/pdf/);
    expect(pdf.body.length).toBeGreaterThan(5000);
  });

  it("the customer accepts with the legal data and a security contact → contract 2026-11-A3 with its issue hash", async () => {
    const res = await http()
      .post(`/api/v1/quotes/${quoteId}/public/accept?token=${quoteToken}`)
      .set("x-forwarded-for", "203.0.113.7")
      .set("user-agent", "E2E-A1")
      .send({ ...ACCEPT_BODY, securityContactEmail: "Seguridad@FaseDos.com.pa" });
    if (res.status !== 201) console.error("accept failed:", JSON.stringify(res.body));
    expect(res.status).toBe(201);
    contractId = res.body.contractId;
    contractToken = res.body.contractToken;
    tokens.set(contractId, contractToken);
    expect(res.body.alreadyAccepted).toBe(false);
    expect((await outboxBy("ventas.cotizacion.aceptada.v1", "quoteId", quoteId)).length).toBe(1);
    expect((await outboxBy("ventas.contrato.enviado.v1", "contractId", contractId)).length).toBe(1);
    const q = await db.query.quotes.findFirst({ where: eq(schema.quotes.id, quoteId) });
    expect(q?.acceptedFrom).toEqual({ ip: "203.0.113.7", userAgent: "E2E-A1" });
    const c = await http().get(`/api/v1/contracts/${contractId}`).expect(200);
    expect(c.body).toMatchObject({ status: "enviado", number: expect.stringMatching(/^CON-\d{4}-\d{4}$/), users: 18, visitsIncluded: 1, planName: "Negocio", promoCode: "instalacion_gratis", templateVersion: "2026-11-A3" });
    expect(c.body.priceTerms.extraVisitPrice).toBe("40.00");
    expect(c.body.accountDraft.contacts).toContainEqual({ name: "Contacto de seguridad y datos personales", role: SECURITY_CONTACT_ROLE, email: "seguridad@fasedos.com.pa", portalAccess: false });
    const stored = await storage.get("contratos", c.body.pdfKey);
    expect(c.body.pdfSha256).toBe(sha256(stored));
    const lead = await http().get(`/api/v1/leads/${leadId}`).expect(200);
    expect(lead.body.stage).toBe("contrato");
    expect(lead.body.quotes).toEqual([expect.objectContaining({ id: quoteId, status: "aceptada" })]);
    expect(lead.body.contracts).toEqual([expect.objectContaining({ id: contractId, status: "enviado" })]);
    expect(lead.body.quotes[0]).not.toHaveProperty("token");
    const again = await http()
      .post(`/api/v1/quotes/${quoteId}/public/accept?token=${quoteToken}`)
      .send({ company: "Otra Empresa, S.A.", ruc: "155700000-1-2021", dv: "10", legalRepresentative: "Otro Nombre", billingEmail: "otra@fasedos.com.pa", whatsapp: "61124242", sites: [{ name: "Sede", address: "Calle 1, oficina 2" }], consent: true })
      .expect(201);
    expect(again.body).toMatchObject({ contractId, alreadyAccepted: true });
  });

  it("the signing page gets the declarations, the document hash and only the WhatsApp channel; e-mail codes are refused", async () => {
    const pub = await http().get(`/api/v1/contracts/${contractId}/public?token=${contractToken}`).expect(200);
    expect(pub.body).toMatchObject({ status: "enviado", company: "Fase Dos, S.A.", channels: { whatsapp: true, email: false }, templateVersion: "2026-11-A3" });
    expect(pub.body.documentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(pub.body.declarations.version).toBe("2026-11-A3");
    expect(pub.body.declarations.items.map((d: { key: string }) => d.key)).toEqual(["aceptacion", "facultades", "acceso_remoto"]);
    const mail = await http().post(`/api/v1/contracts/${contractId}/public/otp?token=${contractToken}`).send({ channel: "email" }).expect(400);
    expect(mail.body.errors[0]).toEqual({ path: "channel", message: "Para firmar te enviamos el código por WhatsApp. Si no lo recibes, escríbenos y te ayudamos." });
  });

  it("signs with the one-time code: nine evidence items, signed PDF = presented + evidence page, events", async () => {
    const code = await codeOf(contractId);
    const otpBefore = await db.query.otpCodes.findFirst({ where: eq(schema.otpCodes.contractId, contractId), orderBy: (o, { desc }) => [desc(o.createdAt)] });

    const badId = await http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ ...SIGNER, code, signerIdNumber: "8-12" }).expect(400);
    expect(badId.body.errors[0]).toEqual({ path: "signerIdNumber", message: "Revisa el número de documento: por ejemplo 8-123-4567." });
    const otpAfter = await db.query.otpCodes.findFirst({ where: eq(schema.otpCodes.id, otpBefore!.id) });
    expect(otpAfter?.attempts).toBe(otpBefore!.attempts);
    expect(otpAfter?.consumedAt).toBeNull();

    const missing = await http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ code, signerName: "Ana Pérez", accepted: true }).expect(400);
    expect(missing.body.errors.length).toBeGreaterThan(0);

    const wrong = await http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ ...SIGNER, code: code === "000000" ? "111111" : "000000" }).expect(400);
    expect(wrong.body.errors[0].path).toBe("code");

    const unsigned = await storage.get("contratos", (await db.query.contracts.findFirst({ where: eq(schema.contracts.id, contractId) }))!.pdfKey!);
    const signed = await http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).set("x-forwarded-for", "203.0.113.7").set("user-agent", "E2E-A1").send({ ...SIGNER, code });
    if (signed.status !== 201) console.error("sign failed:", JSON.stringify(signed.body));
    expect(signed.status).toBe(201);
    expect(signed.body.status).toBe("firmado");

    const c = await http().get(`/api/v1/contracts/${contractId}`).expect(200);
    expect(c.body.status).toBe("firmado");
    expect(c.body.signatures).toHaveLength(1);
    const s = c.body.signatures[0];
    expect(s).toMatchObject({
      method: "otp_whatsapp",
      signerName: "Ana Pérez",
      signerIdType: "cedula",
      signerIdNumber: "8-123-4567",
      signerRole: "Gerente general",
      authorityDeclared: true,
      remoteAccessAuthorized: true,
      verifiedPhone: "+50761124242",
      otpCode: code,
      ip: "203.0.113.7",
      userAgent: "E2E-A1",
    });
    expect(s.declarations).toHaveLength(3);
    expect(s.evidence).toMatchObject({ environment: "test", declarationsVersion: "2026-11-A3", attempts: 1, otpId: otpBefore!.id });
    expect(s.evidence).not.toHaveProperty("emailFallback");
    expect(s.pdfSha256).toBe(c.body.pdfSha256);
    expect(s.signedPdfSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(s.signedPdfSha256).not.toBe(s.pdfSha256);

    const pdf = await http().get(`/api/v1/contracts/${contractId}/public/pdf?token=${contractToken}`).expect(200);
    expect(pdf.headers["content-disposition"]).toMatch(/firmado/);
    const bytes = pdf.body as Buffer;
    expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    expect(bytes.length).toBeGreaterThan(unsigned.length);
    expect(sha256(bytes)).toBe(s.signedPdfSha256);

    const [ev] = await outboxBy("ventas.contrato.firmado.v1", "contractId", contractId);
    const p = payloadOf<{ link: { url: string }; templateVersion: string; priceTerms: { extraVisitPrice: string }; signature: Record<string, unknown> }>(ev!);
    expect(p.link.url).toContain(`/firma/${contractId}?token=`);
    expect(p.templateVersion).toBe("2026-11-A3");
    expect(p.priceTerms.extraVisitPrice).toBe("40.00");
    expect(p.signature).toMatchObject({ signedPdfSha256: s.signedPdfSha256, pdfSha256: s.pdfSha256, authorityDeclared: true, remoteAccessAuthorized: true, phoneVerified: true, signerRole: "Gerente general", userAgent: "E2E-A1" });
    expect(JSON.stringify(ev!.envelope)).not.toContain("8-123-4567");
    expect((await outboxBy("ventas.promocion.consumida.v1", "contractId", contractId)).length).toBe(1);

    // the same code cannot sign again, and the contract stays signed
    const again = await http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ ...SIGNER, code }).expect(201);
    expect(again.body.status).toBe("firmado");
  });
});

describe("A2: resold internet link (concession ASEP No. 500)", () => {
  const LINK = { site: "Sede principal", monthlyPrice: "65", speedMbps: 200, carrier: "Operador Uno" };
  const BODY = { supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"], internetLinks: [LINK] };

  it("prices the link after its Conecta line, outside the combo, and refuses it through addons[] or on an unknown site", async () => {
    const preview = await http().post("/api/v1/quotes/preview").send(BODY).expect(201);
    expect((preview.body.lines as { code: string }[]).map((l) => l.code)).toEqual(["negocio", "usuario_adicional", "conecta", "enlace_reventa", "instalacion"]);
    expect(preview.body.lines[3]).toMatchObject({ description: "Enlace de internet (reventa) — Sede principal — 200 Mbps, Operador Uno", unitPrice: "65.00", lineTotal: "65.00", recurring: true });
    expect(preview.body.discount).toBe("43.50"); // 10 % of 375 + 60, as without the link
    expect(preview.body.monthlyRecurring).toBe("535.50"); // 375 + 60 + 79 + 65 − 43.50
    expect(preview.body.monthlyTotal).toBe("572.99");
    const viaAddons = await http().post("/api/v1/quotes/preview").send({ supportPlanCode: "negocio", addons: [{ code: "enlace_reventa", qty: 1 }] }).expect(400);
    expect(viaAddons.body.errors[0].path).toBe("addons");
    const unknown = await http().post("/api/v1/quotes/preview").send({ ...BODY, internetLinks: [{ ...LINK, site: "Otra" }] }).expect(400);
    expect(unknown.body.errors[0].message).toMatch(/not a Conecta site/);
    await http().post("/api/v1/quotes/preview").send({ ...BODY, internetLinks: [{ ...LINK, monthlyPrice: "65,00" }] }).expect(400);
  });

  it("the snapshot reaches the contract and ventas.contrato.firmado (current template 2026-11-A3)", async () => {
    const lead = await http().post("/api/v1/leads/manual").send({ name: `${NAME} reventa`, company: "Fase Dos, S.A.", phone: "6112-4242", email: "ana@fasedos.com.pa", need: "combo", users: 18 }).expect(201);
    const q = await http().post(`/api/v1/leads/${lead.body.id}/quotes`).send(BODY).expect(201);
    expect(q.body.priceTerms.internetLinks).toEqual([{ site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Operador Uno" }]);
    expect(q.body.priceTerms.comboPercent).toBe("10.00");
    const sent = await http().post(`/api/v1/quotes/${q.body.id}/send`).expect(201);
    const acc = await http().post(`/api/v1/quotes/${q.body.id}/public/accept?token=${sent.body.token}`).send(ACCEPT_BODY).expect(201);
    tokens.set(acc.body.contractId, acc.body.contractToken);
    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, acc.body.contractId));
    expect(row!.templateVersion).toBe("2026-11-A3");
    expect(row!.monthlyTotal).toBe("572.99");
    expect(row!.priceTerms?.internetLinks).toHaveLength(1);
    const code = await codeOf(acc.body.contractId);
    await http().post(`/api/v1/contracts/${acc.body.contractId}/public/sign?token=${acc.body.contractToken}`).send({ ...SIGNER, code }).expect(201);
    const [ev] = await outboxBy("ventas.contrato.firmado.v1", "contractId", acc.body.contractId);
    const p = payloadOf<{ templateVersion: string; monthlyTotal: { amount: string }; priceTerms: { internetLinks: unknown[] }; internet: { sites: string[] } }>(ev!);
    expect(p.templateVersion).toBe("2026-11-A3");
    expect(p.monthlyTotal.amount).toBe("572.99");
    expect(p.priceTerms.internetLinks).toEqual([{ site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Operador Uno" }]);
    expect(p.internet.sites).toEqual(["Sede principal"]);
  });
});

describe("A3: other products and services (written, run by the owner)", () => {
  const LAPTOP = { kind: "computadoras", description: "Laptop de 14 pulgadas", qty: 2, unitPrice: "449.99", billing: "unico" };
  const M365 = { kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.5", billing: "mensual" };

  it("a quote of only product lines: the catalogue's ITBMS rate, one-time and monthly apart, no combo", async () => {
    const preview = await http().post("/api/v1/quotes/preview").send({ items: [LAPTOP, M365] }).expect(201);
    expect((preview.body.lines as { code: string }[]).map((l) => l.code)).toEqual(["producto_computadoras", "producto_licencias"]);
    expect(preview.body).toMatchObject({ discount: "0.00", oneTime: "899.98", monthlyTotal: "133.75", itbms: "71.75", total: "1096.73" });
    expect(preview.body.split).toEqual({ oneTime: { subtotal: "899.98", itbms: "63.00", total: "962.98" }, monthly: { subtotal: "125.00", itbms: "8.75", total: "133.75" } });
    await http().post("/api/v1/quotes/preview").send({}).expect(400);
    await http().post("/api/v1/quotes/preview").send({ items: [{ ...LAPTOP, unitPrice: "0" }] }).expect(400);
    await http().post("/api/v1/quotes/preview").send({ items: [{ ...LAPTOP, kind: "telefonos" }] }).expect(400);
    await http().post("/api/v1/quotes/preview").send({ items: [{ ...LAPTOP, description: " " }] }).expect(400);
  });

  it("Pablo 17-12: the ERP modifies a quote in place and the customer changes quantities on the public page", async () => {
    const lead = await http().post("/api/v1/leads/manual").send({ name: `${NAME} editable`, company: "Edita, S.A.", phone: "6112-4243", email: "edita@test.vijor", need: "otros" }).expect(201);
    const q = await http().post(`/api/v1/leads/${lead.body.id}/quotes`).send({ items: [LAPTOP] }).expect(201);
    const edited = await http().put(`/api/v1/quotes/${q.body.id}`).send({ items: [{ ...LAPTOP, qty: 3 }, M365] }).expect(200);
    expect(edited.body).toMatchObject({ number: q.body.number, status: "borrador", monthlyTotal: "133.75" });
    // sent: the customer lowers the laptops to 1 and removes Microsoft 365 (storage stubbed: the PDF is re-rendered)
    const put = storage.put.bind(storage);
    storage.put = () => Promise.resolve(undefined as never);
    try {
      await db.update(schema.quotes).set({ status: "enviada" }).where(eq(schema.quotes.id, q.body.id));
      const token = edited.body.token as string;
      const pub = await http().get(`/api/v1/quotes/${q.body.id}/public?token=${token}`).expect(200);
      expect(pub.body.editable.items).toEqual([{ index: 0, description: LAPTOP.description, qty: 3 }, { index: 1, description: M365.description, qty: 10 }]);
      const changed = await http().post(`/api/v1/quotes/${q.body.id}/public/quantities?token=${token}`).send({ items: [{ index: 0, qty: 1 }, { index: 1, qty: 0 }] }).expect(200);
      expect(changed.body).toMatchObject({ monthlyTotal: "0.00", total: "481.49" });
      await http().post(`/api/v1/quotes/${q.body.id}/public/quantities?token=${token}`).send({ items: [{ index: 0, qty: 0 }] }).expect(400);
    } finally {
      storage.put = put;
    }
  });

  it("the combo stays on the support plan when there are product lines", async () => {
    const preview = await http().post("/api/v1/quotes/preview").send({ supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"], items: [M365] }).expect(201);
    expect(preview.body.discount).toBe("43.50"); // 10 % of 375 + 60, as without the line
    expect((preview.body.lines as { code: string }[]).map((l) => l.code)).toEqual(["negocio", "usuario_adicional", "conecta", "producto_licencias", "instalacion"]);
  });

  it("items only → contract planCode productos (template 2026-11-A3) → ventas.contrato.firmado with priceTerms.items; the public pages split the totals", async () => {
    const lead = await http().post("/api/v1/leads/manual").send({ name: `${NAME} productos`, company: "Fase Dos, S.A.", phone: "6112-4242", email: "ana@fasedos.com.pa", need: "otros" }).expect(201);
    const q = await http().post(`/api/v1/leads/${lead.body.id}/quotes`).send({ items: [LAPTOP] }).expect(201);
    expect(q.body.priceTerms).toMatchObject({ itbmsRate: "0.07", items: [{ ...LAPTOP, unitPrice: "449.99" }] });
    expect(q.body.priceTerms.supportPlan).toBeUndefined();
    expect(q.body).toMatchObject({ total: "962.98", monthlyTotal: "0.00" });
    const sent = await http().post(`/api/v1/quotes/${q.body.id}/send`).expect(201);
    const pub = await http().get(`/api/v1/quotes/${q.body.id}/public?token=${sent.body.token}`).expect(200);
    expect(pub.body.split).toEqual({ oneTime: { subtotal: "899.98", itbms: "63.00", total: "962.98" }, monthly: { subtotal: "0.00", itbms: "0.00", total: "0.00" } });
    const acc = await http().post(`/api/v1/quotes/${q.body.id}/public/accept?token=${sent.body.token}`).send(ACCEPT_BODY).expect(201);
    tokens.set(acc.body.contractId, acc.body.contractToken);
    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, acc.body.contractId));
    expect(row).toMatchObject({ planCode: "productos", planName: "Otros productos y servicios", users: 0, visitsIncluded: 0, templateVersion: "2026-11-A3", monthlyTotal: "0.00" });
    const cpub = await http().get(`/api/v1/contracts/${acc.body.contractId}/public?token=${acc.body.contractToken}`).expect(200);
    expect(cpub.body.declarations.version).toBe("2026-11-A3");
    expect(cpub.body.lines).toEqual([{ description: "Computadoras: Laptop de 14 pulgadas", qty: 2, lineTotal: "899.98", recurring: false }]);
    const code = await codeOf(acc.body.contractId);
    await http().post(`/api/v1/contracts/${acc.body.contractId}/public/sign?token=${acc.body.contractToken}`).send({ ...SIGNER, code }).expect(201);
    const [ev] = await outboxBy("ventas.contrato.firmado.v1", "contractId", acc.body.contractId);
    const p = payloadOf<{ planCode: string; users: number; monthlyTotal: { amount: string }; priceTerms: { items: unknown[] }; internet?: unknown; templateVersion: string }>(ev!);
    expect(p).toMatchObject({ planCode: "productos", users: 1, monthlyTotal: { amount: "0.00" }, templateVersion: "2026-11-A3" });
    expect(p.internet).toBeUndefined();
    expect(p.priceTerms.items).toHaveLength(1);
  });
});

describe("A1 signing guarantees", () => {
  it("two parallel signs with one code → one signature, one ContratoFirmado, one PromocionConsumida", async () => {
    const { contractId, contractToken } = await newContract("paralelo");
    const code = await codeOf(contractId);
    const [a, b] = await Promise.all([
      http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ ...SIGNER, code }),
      http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ ...SIGNER, code }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(201);
    for (const r of [a, b]) {
      if (r.status === 201) expect(r.body.status).toBe("firmado");
      else {
        expect(r.status).toBe(400);
        expect(r.body.errors[0].path).toBe("code");
      }
    }
    expect(await db.select().from(schema.signatureEvents).where(eq(schema.signatureEvents.contractId, contractId))).toHaveLength(1);
    expect(await outboxBy("ventas.contrato.firmado.v1", "contractId", contractId)).toHaveLength(1);
    expect(await outboxBy("ventas.promocion.consumida.v1", "contractId", contractId)).toHaveLength(1);
  });

  it("a stored document replaced before signing is refused (409 contract) and the code stays consumed", async () => {
    const { contractId, contractToken } = await newContract("alterado");
    const c = await db.query.contracts.findFirst({ where: eq(schema.contracts.id, contractId) });
    await storage.put("contratos", c!.pdfKey!, Buffer.from("%PDF-1.4 documento cambiado"), "application/pdf");
    const code = await codeOf(contractId);
    const res = await http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ ...SIGNER, code }).expect(409);
    expect(res.body.errors[0]).toEqual({ path: "contract", message: "No pudimos verificar el documento. Escríbenos antes de firmar." });
    const otp = await db.query.otpCodes.findFirst({ where: eq(schema.otpCodes.contractId, contractId), orderBy: (o, { desc }) => [desc(o.createdAt)] });
    expect(otp?.consumedAt).not.toBeNull();
    expect((await db.query.contracts.findFirst({ where: eq(schema.contracts.id, contractId) }))?.status).toBe("enviado");
  });

  it("an admin allows the e-mail code for one contract; that signature has no verified phone and records who allowed it", async () => {
    const { contractId, contractToken } = await newContract("correo");
    await http().post(`/api/v1/contracts/${contractId}/public/otp?token=${contractToken}`).send({ channel: "email" }).expect(400);
    await http().post(`/api/v1/contracts/${contractId}/allow-email-otp`).send({ reason: "x" }).expect(400);
    await http().post(`/api/v1/contracts/${contractId}/allow-email-otp`).send({ reason: "El cliente no usa WhatsApp" }).expect(201);
    const pub = await http().get(`/api/v1/contracts/${contractId}/public?token=${contractToken}`).expect(200);
    expect(pub.body.channels).toEqual({ whatsapp: true, email: true });
    const code = await codeOf(contractId, "email");
    await http().post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ ...SIGNER, code }).expect(201);
    const [s] = await db.select().from(schema.signatureEvents).where(eq(schema.signatureEvents.contractId, contractId));
    expect(s).toMatchObject({ method: "otp_email", verifiedPhone: null });
    expect((s!.evidence as { emailFallback: { allowedBy: string; reason: string } }).emailFallback).toMatchObject({ reason: "El cliente no usa WhatsApp" });
    const [ev] = await outboxBy("ventas.contrato.firmado.v1", "contractId", contractId);
    expect(payloadOf<{ signature: { phoneVerified: boolean } }>(ev!).signature.phoneVerified).toBe(false);
    // a signed contract cannot be switched any more
    await http().post(`/api/v1/contracts/${contractId}/allow-email-otp`).send({ reason: "Otra vez, por si acaso" }).expect(409);
  });

  it("a plan quote created before A1 (no price snapshot) is no longer acceptable and shows as vencida", async () => {
    const lead = await http().post("/api/v1/leads/manual").send({ name: `${NAME} previa`, company: "Fase Dos, S.A.", phone: "6112-4242", need: "soporte" }).expect(201);
    const q = await http().post(`/api/v1/leads/${lead.body.id}/quotes`).send({ supportPlanCode: "negocio", users: 15 }).expect(201);
    const sent = await http().post(`/api/v1/quotes/${q.body.id}/send`).expect(201);
    await db.update(schema.quotes).set({ priceTerms: null }).where(eq(schema.quotes.id, q.body.id));
    const pub = await http().get(`/api/v1/quotes/${q.body.id}/public?token=${sent.body.token}`).expect(200);
    expect(pub.body.status).toBe("vencida");
    const res = await http().post(`/api/v1/quotes/${q.body.id}/public/accept?token=${sent.body.token}`).send(ACCEPT_BODY).expect(409);
    expect(res.body.errors[0]).toEqual({ path: "quote", message: "Esta cotización ya no está vigente. Escríbenos por WhatsApp y te enviamos una actualizada." });
  });

  it("a Conecta-only quote keeps the SLA rule in its snapshot but has no support plan", async () => {
    const res = await http().post("/api/v1/quotes/preview").send({ internetSites: ["Sede A"] }).expect(201);
    expect(res.body.monthlyTotal).toBe("84.53");
  });
});
