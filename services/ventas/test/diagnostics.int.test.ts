import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, StorageService, bootstrapService, loadEnv } from "@vijor/service-kit";
import { and, eq, inArray } from "drizzle-orm";
import request from "supertest";
import { v4 as uuidv4 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DiagnosticsService } from "../src/application/diagnostics.service.js";
import { siteSignatureHeader } from "../src/domain/site-lead.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Phase O3: the self-diagnosis relay — signature, idempotency, signed links, the vendedora's task and the bill photo. */
process.env["SERVICE_NAME"] ??= "ventas";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["THROTTLE_LIMIT"] = "1000";
delete process.env["TURNSTILE_SECRET"];
process.env["DATABASE_URL"] ??= "postgresql://ventas:ventas_dev_password@localhost:5432/vijor_ventas";
process.env["NATS_URL"] ??= "nats://localhost:4222";
const SECRET = "d".repeat(48);
process.env["SITE_DIAG_HMAC_SECRET"] = SECRET;
process.env["DIAG_LINK_SECRET"] = "l".repeat(48);

let app: INestApplication;
let db: Database<typeof schema>;
const NAME = `TEST Diag ${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const ANSWERS = { users: 6, sites: 1, businessType: "Farmacia", problems: ["se_cae"] };
const CONN = { downMbps: 48.2, upMbps: 9.1, latencyMs: 21, jitterMs: 3, lossPct: 0 };
const BASE = { client: { ip: "203.0.113.9", userAgent: "vitest" }, turnstile: { verified: true } };

const relay = (body: unknown, delivery = uuidv4(), secret = SECRET) => {
  const raw = JSON.stringify(body);
  return request(app.getHttpServer())
    .post("/api/v1/site/diagnosticos")
    .set("content-type", "application/json")
    .set("x-vijor-signature", siteSignatureHeader(secret, Math.floor(Date.now() / 1000), raw))
    .set("x-vijor-delivery", delivery)
    .send(raw);
};

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false, jsonLimit: "2mb" });
  db = app.get<Database<typeof schema>>(DB);
});

afterAll(async () => {
  try {
    const mine = (await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.contactName, NAME))).map((l) => l.id);
    if (mine.length > 0) await db.delete(schema.leads).where(inArray(schema.leads.id, mine));
  } finally {
    await app.close();
  }
});

describe("POST /site/diagnosticos", () => {
  let leadId = "";

  it("without a link creates the lead, stores the diagnosis and logs it as done", async () => {
    const delivery = uuidv4();
    const body = { ...BASE, step: "listo", answers: ANSWERS, connection: CONN, contact: { kind: "contacto", consent: true, name: NAME, phone: "6000-1234", company: "Farmacia Diag" } };
    const res = await relay(body, delivery).expect(201);
    expect(res.body.outcome).toBe("completo");
    leadId = res.body.leadId;
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    expect(lead?.channel).toBe("autodiagnostico");
    const done = await db.select().from(schema.leadActivities).where(eq(schema.leadActivities.leadId, leadId));
    expect(done.map((a) => [a.outcome, !!a.doneAt])).toEqual([["diagnostico_hecho", true]]);

    // the same delivery again stores nothing new
    const again = await relay(body, delivery).expect(200);
    expect(again.body).toEqual({ duplicate: true });
    expect(await db.select().from(schema.diagnostics).where(eq(schema.diagnostics.leadId, leadId))).toHaveLength(1);
  });

  it("with the vendedora's link joins the lead; unfinished becomes a WhatsApp task", async () => {
    const link = await request(app.getHttpServer()).post(`/api/v1/leads/${leadId}/diagnostico-enlace`).expect(200);
    const token = new URL(link.body.url).searchParams.get("e") ?? "";
    expect(token.startsWith(leadId)).toBe(true);
    const res = await relay({ ...BASE, link: token, step: "prueba", answers: ANSWERS }).expect(201);
    expect(res.body).toMatchObject({ leadId, outcome: "fallido" });
    const tasks = await db
      .select()
      .from(schema.leadActivities)
      .where(and(eq(schema.leadActivities.leadId, leadId), eq(schema.leadActivities.kind, "whatsapp")));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.doneAt).toBeNull();
    expect(tasks[0]?.subject).toContain("prueba de conexión");
    expect(tasks[0]?.subject).not.toMatch(/mbps|velocidad/i);
  });

  it("keeps the bill photo and lists it with a short link", async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 7)]);
    const link = await request(app.getHttpServer()).post(`/api/v1/leads/${leadId}/diagnostico-enlace`).expect(200);
    const token = new URL(link.body.url).searchParams.get("e") ?? "";
    await relay({ ...BASE, link: token, step: "listo", answers: ANSWERS, connection: CONN, bill: { contentType: "image/jpeg", data: jpeg.toString("base64") } }).expect(201);
    const list = await request(app.getHttpServer()).get(`/api/v1/leads/${leadId}/diagnosticos`).expect(200);
    expect(list.body).toHaveLength(3);
    expect(list.body[0].billUrl).toMatch(/^https?:\/\//);
    expect(list.body[0].billType).toBe("image/jpeg");
  });

  it("removes bill photos older than 90 days (object and key), keeps the newer ones", async () => {
    const remove = vi.spyOn(app.get(StorageService), "remove").mockResolvedValue();
    const [first] = await db.select().from(schema.diagnostics).where(eq(schema.diagnostics.leadId, leadId)).limit(1);
    const key = `diagnosticos/${first!.id}/factura.jpg`;
    await db.update(schema.diagnostics).set({ billKey: key, billType: "image/jpeg" }).where(eq(schema.diagnostics.id, first!.id));
    const row = { id: first!.id, billKey: key };
    const svc = app.get(DiagnosticsService);
    expect(await svc.purgeBills(new Date())).toBe(0);
    await db.update(schema.diagnostics).set({ createdAt: new Date(Date.now() - 91 * 24 * 3600 * 1000) }).where(eq(schema.diagnostics.id, row.id));
    expect(await svc.purgeBills(new Date())).toBeGreaterThanOrEqual(1);
    expect(remove).toHaveBeenCalledWith("fotos", row.billKey);
    const [after] = await db.select().from(schema.diagnostics).where(eq(schema.diagnostics.id, row.id));
    expect(after?.billKey).toBeNull();
    remove.mockRestore();
  });

  it("refuses a bad signature, a forged link and a lying photo", async () => {
    await relay({ ...BASE, step: "listo", contact: { kind: "contacto", consent: true, name: NAME, phone: "6000-1234" } }, uuidv4(), "x".repeat(48)).expect(401);
    const forged = `${leadId}.${Math.floor(Date.now() / 1000) + 3600}.${"0".repeat(32)}`;
    const bad = await relay({ ...BASE, link: forged, step: "listo" }).expect(400);
    expect(bad.body.message ?? bad.body.detail).toBeDefined();
    const png = { contentType: "image/png", data: Buffer.from("not a png at all").toString("base64") };
    await relay({ ...BASE, step: "listo", bill: png, contact: { kind: "contacto", consent: true, name: NAME, phone: "6000-1234" } }).expect(400);
  });
});
