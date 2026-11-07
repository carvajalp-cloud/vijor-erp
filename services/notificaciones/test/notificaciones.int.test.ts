import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, isNull, like, or } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { NotifyService } from "../src/application/notify.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Simulated adapters: queue → dispatch → mensaje.enviado; OTP; welcome; inbound dev webhook → whatsapp.recibido; verification handshake. */
process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
const PHONE = "50769990001";
const testStart = new Date();

/** The dev database is shared with the running service, so never assume "the last outbox row is ours": filter by subject and payload. */
async function lastEvent(subject: string, match: (payload: Record<string, unknown>) => boolean) {
  const rows = await db.select().from(outbox).where(eq(outbox.subject, subject)).orderBy(desc(outbox.occurredAt)).limit(25);
  return rows.find((r) => match((r.envelope as { payload: Record<string, unknown> }).payload));
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
});

afterAll(async () => {
  await db.delete(schema.messages).where(or(eq(schema.messages.toAddr, PHONE), eq(schema.messages.fromAddr, PHONE), like(schema.messages.toAddr, "%@test.local")));
  await db.delete(schema.conversations).where(or(eq(schema.conversations.waId, PHONE), like(schema.conversations.waId, "%@test.local")));
  await db.delete(schema.leadRm).where(eq(schema.leadRm.phone, `+${PHONE}`));
  await db.delete(schema.accountRm).where(like(schema.accountRm.company, "TEST %"));
  // C10: the events this run wrote never reach NATS when the (stopped) service starts again
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await app.close();
});

describe("outbound", () => {
  it("seeds the es-PA templates", async () => {
    const rows = await db.select().from(schema.templates);
    expect(rows.map((r) => r.code)).toEqual(expect.arrayContaining(["lead_recibido", "visita_confirmada", "firma_otp", "bienvenida_cliente", "bienvenida_portal"]));
  });

  it("queues a rendered WhatsApp message and dispatches it through the simulated adapter → mensaje.enviado", async () => {
    const leadId = uuidv7();
    const id = await notify.inTransaction((tx) => notify.queue(tx, { channel: "whatsapp", to: `+${PHONE}`, templateCode: "firma_otp", variables: { code: "123456" }, correlation: { leadId } }));
    const [queued] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(queued).toMatchObject({ status: "queued", toAddr: PHONE, body: expect.stringContaining("123456") });
    const sent = await notify.tick();
    expect(sent).toBeGreaterThanOrEqual(1);
    const [after] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(after).toMatchObject({ status: "sent" });
    expect(after!.providerId).toMatch(/^sim-wa-/);
    const ev = await lastEvent("notificaciones.mensaje.enviado.v1", (p) => p["messageId"] === id);
    expect(ev).toBeDefined();
    expect((ev!.envelope as { payload: { to: string; correlation: { leadId?: string } } }).payload).toMatchObject({ to: PHONE, correlation: { leadId } });
  });

  it("renders an email subject too", async () => {
    const id = await notify.inTransaction((tx) => notify.queue(tx, { channel: "email", to: "Ana@Test.local", templateCode: "bienvenida_portal", variables: { name: "Ana", email: "ana@test.local", password: "Temp1234abcd", portalUrl: "http://localhost:3102" } }));
    const [m] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m).toMatchObject({ toAddr: "ana@test.local", subject: "Tu acceso al portal de Vijor Networks" });
    expect(m!.body).toContain("Temp1234abcd");
  });

  it("the ERP can read the log", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/messages?limit=5").expect(200);
    expect(res.body.length).toBeGreaterThan(0);
  });
});

describe("inbound WhatsApp", () => {
  it("answers Meta's verification handshake", async () => {
    const ok = await request(app.getHttpServer()).get("/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=abc123").expect(200);
    expect(ok.text).toBe("abc123");
    await request(app.getHttpServer()).get("/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123").expect(403);
  });

  it("matches a known lead by phone, stores the conversation and publishes whatsapp.recibido; duplicates are ignored", async () => {
    const leadId = uuidv7();
    await notify.inTransaction((tx) => notify.upsertLeadRm(tx, { leadId, name: "Ana Test", phone: `+${PHONE}`, stage: "nuevo" }));
    const res = await request(app.getHttpServer()).post("/api/v1/dev/whatsapp/inbound").send({ from: `+${PHONE}`, text: "Hola, ¿ya tienen mi cotización?", name: "Ana" }).expect(201);
    const ev = await lastEvent("notificaciones.whatsapp.recibido.v1", (p) => p["messageId"] === res.body.messageId);
    expect(ev).toBeDefined();
    expect((ev!.envelope as { payload: { matchedLeadId?: string; from: string } }).payload).toMatchObject({ matchedLeadId: leadId, from: PHONE });
    const conv = await db.query.conversations.findFirst({ where: eq(schema.conversations.waId, PHONE) });
    expect(conv?.leadId).toBe(leadId);
    // the real webhook path with the same Meta id is a no-op
    const dup = await request(app.getHttpServer())
      .post("/api/v1/webhooks/whatsapp")
      .send({ entry: [{ changes: [{ value: { messages: [{ id: res.body.messageId, from: PHONE, type: "text", timestamp: "1762466400", text: { body: "repetido" } }] } }] }] })
      .expect(200);
    expect(dup.body.received).toBe(0);
  });
});
