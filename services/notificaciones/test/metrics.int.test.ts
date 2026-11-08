import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv } from "@vijor/service-kit";
import { like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 7 (CONTRACT §10.1, critique M14): notificaciones' message gauges on `GET /metrics` (outside /api, public).
 * One `failed` WhatsApp row and one `queued` e-mail row one hour old are inserted (dedupe keys `test-wp7-metrics-<stamp>-…`,
 * deleted in afterAll); the gauges are numeric and at least reflect them. Shared dev database: the service is stopped
 * while this runs (ENV_NAME=test: no dispatcher picks the queued row).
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

const KEY = `test-wp7-metrics-${Date.now()}`;
let app: INestApplication;
let db: Database<typeof schema>;

const NUM = "(-?[0-9.]+(?:e[+-]?[0-9]+)?|NaN|[+-]Inf)";
function sample(text: string, series: string): number {
  const escaped = series.replace(/[{}"]/g, (c) => `\\${c}`);
  const m = new RegExp(`^${escaped} ${NUM}$`, "m").exec(text);
  return m ? Number(m[1]) : Number.NaN;
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  await db.insert(schema.messages).values([
    { id: uuidv7(), direction: "out", channel: "whatsapp", toAddr: "50769990000", templateCode: "alerta_operacion", body: "TEST WP7 fallido", status: "failed", error: "TEST", attempts: 5, dedupeKey: `${KEY}-failed` },
    { id: uuidv7(), direction: "out", channel: "email", toAddr: "soporte@vijor.test", templateCode: "alerta_operacion", subject: "TEST WP7", body: "TEST WP7 en cola", status: "queued", at: new Date(Date.now() - 60 * 60_000), dedupeKey: `${KEY}-queued` },
  ]);
});

afterAll(async () => {
  if (db) await db.delete(schema.messages).where(like(schema.messages.dedupeKey, `${KEY}-%`));
  await app?.close();
});

describe("GET /metrics — message gauges (CONTRACT §10.1)", () => {
  it("vijor_messages_failed_24h{channel} for both channels, numeric, counting the failed row", async () => {
    const res = await request(app.getHttpServer()).get("/metrics").expect(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.text).toContain("# TYPE vijor_messages_failed_24h gauge");
    const wa = sample(res.text, 'vijor_messages_failed_24h{channel="whatsapp"}');
    const email = sample(res.text, 'vijor_messages_failed_24h{channel="email"}');
    expect(Number.isFinite(wa)).toBe(true);
    expect(Number.isFinite(email)).toBe(true);
    expect(wa).toBeGreaterThanOrEqual(1);
    expect(email).toBeGreaterThanOrEqual(0);
  });

  it("vijor_messages_queued_oldest_age_seconds is numeric and at least the age of the queued row (≥ 1 h)", async () => {
    const res = await request(app.getHttpServer()).get("/metrics").expect(200);
    expect(res.text).toContain("# TYPE vijor_messages_queued_oldest_age_seconds gauge");
    const age = sample(res.text, "vijor_messages_queued_oldest_age_seconds");
    expect(Number.isFinite(age)).toBe(true);
    expect(age).toBeGreaterThanOrEqual(3590);
  });

  it("the ops alert counter is exported with both statuses, and the kit built-ins are there", async () => {
    const res = await request(app.getHttpServer()).get("/metrics").expect(200);
    expect(res.text).toContain("# TYPE vijor_ops_alerts_received_total counter");
    expect(Number.isFinite(sample(res.text, 'vijor_ops_alerts_received_total{status="firing"}'))).toBe(true);
    expect(Number.isFinite(sample(res.text, 'vijor_ops_alerts_received_total{status="resolved"}'))).toBe(true);
    expect(res.text).toMatch(/^vijor_service_info{[^}]*service="notificaciones"[^}]*} 1$/m);
    expect(res.text).not.toContain("vijor_metrics_collect_errors_total{");
  });
});
