import "reflect-metadata";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { desc, inArray, like } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CatalogRmService } from "../src/application/catalog-rm.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 2 end to end against the dev stack (Postgres, NATS, Gotenberg, Garage):
 * catalogue read models → manual lead → quote → send (PDF) → public acceptance with legal data
 * → contract created and sent → OTP → signature → events for clientes/catalogo.
 */
process.env["SERVICE_NAME"] ??= "ventas";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["THROTTLE_LIMIT"] = "1000";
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
const NAME = "TEST Cliente Fase 2";

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  const rm = app.get(CatalogRmService);
  await db.transaction(async (tx) => {
    const base = { recommended: false, active: true, itbmsRate: "0.07", effectiveFrom: new Date().toISOString() };
    await rm.applyPlan(tx, { planCode: "negocio", type: "soporte", name: "Negocio", price: { amount: "300.00", currency: "USD" }, maxUsers: 15, visitsIncluded: 2, ...base, recommended: true });
    await rm.applyPlan(tx, { planCode: "conecta", type: "internet", name: "Conecta", price: { amount: "79.00", currency: "USD" }, maxUsers: 0, visitsIncluded: 0, ...base });
    await rm.applyAddon(tx, { addonCode: "usuario_adicional", name: "Usuario adicional", price: { amount: "15.00", currency: "USD" }, active: true });
    await rm.applyPromo(tx, { promoCode: "instalacion_gratis", kind: "instalacion_gratis", cap: 10, used: 0, startsAt: new Date(Date.now() - 86400000).toISOString(), endsAt: null, active: true, fallbackPrice: { amount: "200.00", currency: "USD" } });
    await rm.applyRule(tx, { ruleCode: "combo_internet", kind: "combo_internet", percent: "10.00", capPercent: null, conditions: {}, active: true });
  });
});

afterAll(async () => {
  const testLeads = await db.select({ id: schema.leads.id }).from(schema.leads).where(like(schema.leads.contactName, "TEST %"));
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
  await app.close();
});

const lastSubjects = async (n: number) => (await db.select({ subject: outbox.subject }).from(outbox).orderBy(desc(outbox.occurredAt)).limit(n)).map((r) => r.subject);

describe("pipeline → quote → acceptance → contract → signature", () => {
  let leadId: string;
  let quoteId: string;
  let quoteToken: string;
  let contractId: string;
  let contractToken: string;

  it("creates a manual lead and moves it in the pipeline", async () => {
    const res = await request(app.getHttpServer()).post("/api/v1/leads/manual").send({ name: NAME, company: "Fase Dos, S.A.", phone: "6112-4242", email: "ana@fasedos.com.pa", need: "combo", users: 18 }).expect(201);
    leadId = res.body.id;
    const moved = await request(app.getHttpServer()).patch(`/api/v1/leads/${leadId}`).send({ stage: "visita", ownerId: "dev" }).expect(200);
    expect(moved.body.stage).toBe("visita");
    expect(await lastSubjects(1)).toEqual(["ventas.lead.actualizado.v1"]);
    await request(app.getHttpServer()).post(`/api/v1/leads/${leadId}/notes`).send({ text: "Visita hecha, quiere combo" }).expect(201);
  });

  it("prices a quote from the read models: Negocio + 3 extra users + Conecta with combo and free installation", async () => {
    const preview = await request(app.getHttpServer()).post("/api/v1/quotes/preview").send({ supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"] }).expect(201);
    expect(preview.body.monthlyRecurring).toBe("389.50"); // 300 + 45 + 79 − 34.50
    expect(preview.body.discount).toBe("34.50");
    expect(preview.body.promoApplied).toBe("instalacion_gratis");
    const created = await request(app.getHttpServer()).post(`/api/v1/leads/${leadId}/quotes`).send({ supportPlanCode: "negocio", users: 18, internetSites: ["Sede principal"] }).expect(201);
    quoteId = created.body.id;
    expect(created.body.number).toMatch(/^COT-\d{4}-\d{4}$/);
    expect(created.body.status).toBe("borrador");
  });

  it("sends the quote: PDF in Garage, lead → cotizado, ventas.cotizacion.enviada with the public link", async () => {
    const sent = await request(app.getHttpServer()).post(`/api/v1/quotes/${quoteId}/send`).expect(201);
    expect(sent.body.status).toBe("enviada");
    expect(sent.body.pdfKey).toMatch(/^quotes\//);
    quoteToken = sent.body.token;
    const subjects = await lastSubjects(2);
    expect(subjects).toContain("ventas.cotizacion.enviada.v1");
    const lead = await request(app.getHttpServer()).get(`/api/v1/leads/${leadId}`).expect(200);
    expect(lead.body.stage).toBe("cotizado");
    const pub = await request(app.getHttpServer()).get(`/api/v1/quotes/${quoteId}/public?token=${quoteToken}`).expect(200);
    expect(pub.body).toMatchObject({ status: "enviada", monthlyTotal: "416.77", hasPdf: true });
    const pdf = await request(app.getHttpServer()).get(`/api/v1/quotes/${quoteId}/public/pdf?token=${quoteToken}`).expect(200);
    expect(pdf.headers["content-type"]).toMatch(/application\/pdf/);
    expect(pdf.body.length).toBeGreaterThan(5000);
  });

  it("the customer accepts with the legal data → contract created and sent for signature, lead → contrato", async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/quotes/${quoteId}/public/accept?token=${quoteToken}`)
      .send({
        company: "Fase Dos, S.A.",
        ruc: "155700000-1-2020",
        dv: "45",
        legalRepresentative: "Ana Pérez",
        billingEmail: "ana@fasedos.com.pa",
        whatsapp: "6112-4242",
        sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }],
        consent: true,
      });
    if (res.status !== 201) console.error("accept failed:", JSON.stringify(res.body));
    expect(res.status).toBe(201);
    contractId = res.body.contractId;
    contractToken = res.body.contractToken;
    expect(res.body.alreadyAccepted).toBe(false);
    const subjects = await lastSubjects(4);
    expect(subjects).toContain("ventas.cotizacion.aceptada.v1");
    expect(subjects).toContain("ventas.contrato.enviado.v1");
    const c = await request(app.getHttpServer()).get(`/api/v1/contracts/${contractId}`).expect(200);
    expect(c.body).toMatchObject({ status: "enviado", number: expect.stringMatching(/^CON-\d{4}-\d{4}$/), users: 18, promoCode: "instalacion_gratis" });
    expect(c.body.pdfKey).toMatch(/^contracts\//);
    const lead = await request(app.getHttpServer()).get(`/api/v1/leads/${leadId}`).expect(200);
    expect(lead.body.stage).toBe("contrato");
    // the lead detail carries its quotes and contracts (the ERP lead page lists them)
    expect(lead.body.quotes).toEqual([expect.objectContaining({ id: quoteId, status: "aceptada" })]);
    expect(lead.body.contracts).toEqual([expect.objectContaining({ id: contractId, status: "enviado" })]);
    expect(lead.body.quotes[0]).not.toHaveProperty("token");
    // accepting twice is idempotent (the input is validated first, so it must be a valid body)
    const again = await request(app.getHttpServer())
      .post(`/api/v1/quotes/${quoteId}/public/accept?token=${quoteToken}`)
      .send({ company: "Otra Empresa, S.A.", ruc: "155700000-1-2021", dv: "10", legalRepresentative: "Otro Nombre", billingEmail: "otra@fasedos.com.pa", whatsapp: "61124242", sites: [{ name: "Sede", address: "Calle 1, oficina 2" }], consent: true })
      .expect(201);
    expect(again.body).toMatchObject({ contractId, alreadyAccepted: true });
  });

  it("signs with the one-time code: evidence stored, signed PDF, ventas.contrato.firmado + promocion.consumida", async () => {
    const pub = await request(app.getHttpServer()).get(`/api/v1/contracts/${contractId}/public?token=${contractToken}`).expect(200);
    expect(pub.body).toMatchObject({ status: "enviado", company: "Fase Dos, S.A.", channels: { whatsapp: true, email: true } });
    const otp = await request(app.getHttpServer()).post(`/api/v1/contracts/${contractId}/public/otp?token=${contractToken}`).send({ channel: "whatsapp" }).expect(201);
    expect(otp.body.to).toMatch(/4242$/);
    const [event] = await db.select().from(outbox).orderBy(desc(outbox.occurredAt)).limit(1);
    expect(event?.subject).toBe("ventas.firma.otp_generado.v1");
    const code = (event!.envelope as { payload: { code: string } }).payload.code;

    const wrong = await request(app.getHttpServer()).post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ code: code === "000000" ? "111111" : "000000", signerName: "Ana Pérez", accepted: true }).expect(400);
    expect(wrong.body.errors[0].path).toBe("code");

    const signed = await request(app.getHttpServer()).post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ code, signerName: "Ana Pérez", accepted: true }).expect(201);
    expect(signed.body.status).toBe("firmado");
    const subjects = await lastSubjects(3);
    expect(subjects).toContain("ventas.contrato.firmado.v1");
    expect(subjects).toContain("ventas.promocion.consumida.v1");
    const c = await request(app.getHttpServer()).get(`/api/v1/contracts/${contractId}`).expect(200);
    expect(c.body.status).toBe("firmado");
    expect(c.body.signatures).toHaveLength(1);
    expect(c.body.signatures[0]).toMatchObject({ method: "otp_whatsapp", signerName: "Ana Pérez" });
    expect(c.body.signatures[0].pdfSha256).toMatch(/^[0-9a-f]{64}$/);
    const pdf = await request(app.getHttpServer()).get(`/api/v1/contracts/${contractId}/public/pdf?token=${contractToken}`).expect(200);
    expect(pdf.headers["content-disposition"]).toMatch(/firmado/);
    // the same code cannot sign again, and the contract stays signed
    const again = await request(app.getHttpServer()).post(`/api/v1/contracts/${contractId}/public/sign?token=${contractToken}`).send({ code, signerName: "Ana Pérez", accepted: true }).expect(201);
    expect(again.body.status).toBe("firmado");
  });
});
