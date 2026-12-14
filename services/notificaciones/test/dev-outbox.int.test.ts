import "reflect-metadata";

import { ForbiddenException, type INestApplication } from "@nestjs/common";
import { DB, type Database, ENV, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, or } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentService } from "../src/application/agent.service.js";
import { NotifyService } from "../src/application/notify.service.js";
import { waId } from "../src/domain/templates.js";
import { DEV_OUTBOX_SUBJECTS, MessagesController, devOutboxQuery } from "../src/http/messages.controller.js";
import type { NotificacionesEnv } from "../src/infrastructure/adapters.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT §5.4, B2: `GET /dev/outbox` (admin, dev gate) shows only the four allow-listed subjects and answers 403
 * `dev_only` outside dev|test. The rows come from a simulated inbound BAJA (preferencia.cambiada) and a normal one
 * (whatsapp.recibido) of TEST numbers; the run's outbox rows are marked published in afterAll.
 */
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

const testStart = new Date();
const phones: string[] = [];
const inboundIds: string[] = [];

let app: INestApplication;
let db: Database<typeof schema>;

function testPhone(): string {
  const wa = waId(`6${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`);
  phones.push(wa);
  return wa;
}

interface DevRow {
  id: string;
  subject: string;
  occurredAt: string;
  payload: { messageId?: string };
}

beforeAll(async () => {
  const baseEnv = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: baseEnv, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
});

afterAll(async () => {
  if (db && phones.length > 0) {
    await db.delete(schema.messages).where(or(inArray(schema.messages.toAddr, phones), inArray(schema.messages.fromAddr, phones)));
    await db.delete(schema.conversations).where(inArray(schema.conversations.waId, phones));
    await db.delete(schema.marketingSuppressions).where(inArray(schema.marketingSuppressions.address, phones));
    if (inboundIds.length > 0) await db.delete(schema.webhookInbox).where(and(eq(schema.webhookInbox.source, "whatsapp"), inArray(schema.webhookInbox.externalId, inboundIds)));
  }
  if (db) await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await app?.close();
});

describe("GET /dev/outbox (CONTRACT §5.4, B2)", () => {
  it("D1 the allow-list is exactly the four notificaciones subjects", () => {
    expect([...DEV_OUTBOX_SUBJECTS]).toEqual([
      "notificaciones.preferencia.cambiada.v1",
      "notificaciones.whatsapp.recibido.v1",
      "notificaciones.mensaje.enviado.v1",
      "notificaciones.mensaje.fallido.v1",
    ]);
  });

  it("D2 shows a BAJA's preferencia.cambiada and a normal message's whatsapp.recibido, filtered by subject and since; never another subject", async () => {
    const http = request(app.getHttpServer());
    const since = new Date(Date.now() - 1000).toISOString();
    const baja = (await http.post("/api/v1/dev/whatsapp/inbound").send({ from: testPhone(), text: "BAJA" }).expect(201)).body as { messageId: string };
    const hola = (await http.post("/api/v1/dev/whatsapp/inbound").send({ from: testPhone(), text: "Hola, necesito ayuda" }).expect(201)).body as { messageId: string };
    inboundIds.push(baja.messageId, hola.messageId);

    const all = (await http.get("/api/v1/dev/outbox").query({ since, limit: 200 }).expect(200)).body as DevRow[];
    const allowed: readonly string[] = DEV_OUTBOX_SUBJECTS;
    expect(all.length).toBeGreaterThan(0);
    for (const r of all) expect(allowed).toContain(r.subject);
    expect(all.some((r) => r.subject === "notificaciones.preferencia.cambiada.v1" && r.payload.messageId === baja.messageId)).toBe(true);
    expect(all.some((r) => r.subject === "notificaciones.whatsapp.recibido.v1" && r.payload.messageId === hola.messageId)).toBe(true);
    // B1: a non-customer BAJA never becomes whatsapp.recibido
    expect(all.some((r) => r.subject === "notificaciones.whatsapp.recibido.v1" && r.payload.messageId === baja.messageId)).toBe(false);
    for (const r of all) expect(Date.parse(r.occurredAt)).toBeGreaterThanOrEqual(Date.parse(since));

    const pref = (await http.get("/api/v1/dev/outbox").query({ subject: "notificaciones.preferencia.cambiada.v1", since }).expect(200)).body as DevRow[];
    expect(pref.every((r) => r.subject === "notificaciones.preferencia.cambiada.v1")).toBe(true);
    expect(pref.some((r) => r.payload.messageId === baja.messageId)).toBe(true);

    // a subject outside the allow-list (even a notificaciones one) returns nothing
    expect((await http.get("/api/v1/dev/outbox").query({ subject: "ventas.lead.creado.v1" }).expect(200)).body).toEqual([]);
    expect((await http.get("/api/v1/dev/outbox").query({ subject: "notificaciones.otro.v1" }).expect(200)).body).toEqual([]);
    // validation: limit ≤ 200, since a datetime, no unknown keys
    await http.get("/api/v1/dev/outbox").query({ limit: 201 }).expect(400);
    await http.get("/api/v1/dev/outbox").query({ since: "ayer" }).expect(400);
    await http.get("/api/v1/dev/outbox").query({ foo: 1 }).expect(400);
    expect(devOutboxQuery.parse({}).limit).toBe(50);
  });

  it("D3 403 dev_only outside dev|test (and the simulated inbound too)", async () => {
    const env = app.get<NotificacionesEnv>(ENV);
    for (const envName of ["prod", "staging"]) {
      const controller = new MessagesController(db, app.get(NotifyService), { ...env, ENV_NAME: envName } as NotificacionesEnv, app.get(AgentService));
      await expect(controller.devOutbox({ limit: 10 })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(controller.devInbound({ from: "50760000000", text: "BAJA" })).rejects.toBeInstanceOf(ForbiddenException);
      const err = await controller.devOutbox({ limit: 10 }).catch((e: unknown) => e);
      expect(JSON.stringify((err as ForbiddenException).getResponse())).toContain("dev_only");
    }
  });
});
