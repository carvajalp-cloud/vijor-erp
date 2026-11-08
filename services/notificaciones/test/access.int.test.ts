import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT §5.6, §19 M3, §16.2 (notificaciones): `GET /messages?accountId=` is an access to that customer's messages →
 * one `notificaciones.consulta.registrada` (resource `mensajes`) through the kit's OutboxAccessSink, throttled to one per
 * actor/account per 10 minutes; without `accountId`, and on `/conversations`, nothing is recorded. AUTH_DISABLED: the
 * request is the dev admin (actor `staff`, sub `dev`, app `api`). Shared dev database: the service is stopped while this
 * runs; the run's outbox rows are marked published in afterAll.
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

const SUBJECT = "notificaciones.consulta.registrada.v1";
const testStart = new Date();

let app: INestApplication;
let db: Database<typeof schema>;

/** consulta.registrada rows of this run (optionally for one account). */
function accessRows(accountId?: string) {
  return db
    .select({ envelope: outbox.envelope })
    .from(outbox)
    .where(and(eq(outbox.subject, SUBJECT), gte(outbox.occurredAt, testStart), ...(accountId ? [sql`${outbox.envelope}->'payload'->>'accountId' = ${accountId}`] : [])));
}

/** The recorder writes after the answer is sent (fire and forget): wait until `n` rows exist or the timeout passes. */
async function settle(accountId: string | undefined, n: number, timeoutMs = 3_000) {
  const until = Date.now() + timeoutMs;
  let rows = await accessRows(accountId);
  while (rows.length < n && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    rows = await accessRows(accountId);
  }
  return rows;
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
});

afterAll(async () => {
  if (db) await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await app?.close();
});

describe("access log (CONTRACT §5.6, §19 M3)", () => {
  it("A1 two reads of /messages?accountId= within 10 minutes → one notificaciones.consulta.registrada (mensajes, staff dev, consulta)", async () => {
    const accountId = uuidv7();
    await request(app.getHttpServer()).get(`/api/v1/messages?accountId=${accountId}&limit=5`).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/messages?accountId=${accountId}`).expect(200);
    const rows = await settle(accountId, 2, 1_500);
    expect(rows).toHaveLength(1);
    const payload = (rows[0]?.envelope as { payload: Record<string, unknown> }).payload;
    expect(payload).toMatchObject({ accountId, resource: "mensajes", action: "consulta", actor: { kind: "staff", sub: "dev", app: "api" } });
    expect(payload["resourceId"]).toBeUndefined();
    expect(typeof payload["accessId"]).toBe("string");
  });

  it("A2 another account is its own entry", async () => {
    const other = uuidv7();
    await request(app.getHttpServer()).get(`/api/v1/messages?accountId=${other}`).expect(200);
    expect(await settle(other, 1)).toHaveLength(1);
  });

  it("A3 without accountId, with a filter that is not an account, a rejected query and /conversations: nothing recorded", async () => {
    const before = (await settle(undefined, 0)).length;
    await request(app.getHttpServer()).get("/api/v1/messages?limit=5").expect(200);
    await request(app.getHttpServer()).get(`/api/v1/messages?ticketId=${uuidv7()}`).expect(200);
    await request(app.getHttpServer()).get("/api/v1/messages?accountId=no-es-uuid").expect(400);
    await request(app.getHttpServer()).get("/api/v1/conversations?limit=5").expect(200);
    await new Promise((r) => setTimeout(r, 800));
    expect(await accessRows()).toHaveLength(before);
  });
});
