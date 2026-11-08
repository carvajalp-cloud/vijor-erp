import "reflect-metadata";

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { type INestApplication, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import type { NatsConnection } from "nats";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { JwtAuthGuard } from "../auth/jwt.js";
import { bootstrapService } from "../bootstrap.js";
import { createDatabase, type DatabaseHandle } from "../db/database.js";
import { baseEnvSchema } from "../env.js";
import { createLogger } from "../logger.js";
import { DB, ENV, LOGGER, NATS } from "../tokens.js";

import { BuiltinMetrics } from "./builtin.js";
import { MetricsController } from "./metrics.controller.js";
import { MetricsRegistry } from "./metrics.js";

/**
 * Phase 7 (CONTRACT §21, critique M1): the kit's /metrics on a THROWAWAY database `vijor_p7_kit_<stamp>` created with
 * the Postgres admin role (PG_ADMIN_USER / PG_ADMIN_PASSWORD from the environment or the repository's root `.env`),
 * kit tables created by the test, rows committed, the database dropped in afterAll. Never a live service database
 * (its relay would publish the fake rows). No relay, no consumers: NATS is a closed connection → vijor_nats_up 0.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

function rootEnv(key: string): string | undefined {
  try {
    for (const line of readFileSync(join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Z0-9_]+)=(.*)$/.exec(line);
      if (!m || m[1] !== key) continue;
      const raw = (m[2] ?? "").replace(/\s+#.*$/, "").trim();
      return raw.replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const ADMIN_USER = process.env["PG_ADMIN_USER"] ?? rootEnv("PG_ADMIN_USER") ?? "vijor_admin";
const ADMIN_PASSWORD = process.env["PG_ADMIN_PASSWORD"] ?? rootEnv("PG_ADMIN_PASSWORD");
const PG_HOST = process.env["PG_HOST"] ?? "localhost";
const PG_PORT = Number(process.env["PG_PORT"] ?? 5432);
const DB_NAME = `vijor_p7_kit_${Date.now()}`;

const adminUrl = (database: string) =>
  `postgresql://${encodeURIComponent(ADMIN_USER)}:${encodeURIComponent(ADMIN_PASSWORD ?? "")}@${PG_HOST}:${PG_PORT}/${database}`;

const KIT_TABLES = `
create table outbox (
  id uuid primary key, subject text not null, type text not null, version integer not null,
  occurred_at timestamptz not null, tenant_id text not null, correlation_id uuid not null, causation_id uuid,
  envelope jsonb not null, attempts integer not null default 0, last_error text, published_at timestamptz);
create index outbox_pending_idx on outbox (published_at, occurred_at);
create table inbox (event_id uuid primary key, subject text not null, received_at timestamptz not null default now(), processed_at timestamptz);
create table webhook_inbox (
  source text not null, external_id text not null, received_at timestamptz not null default now(),
  processed_at timestamptz, payload jsonb, primary key (source, external_id));`;

const closedNats = { isClosed: () => true, drain: () => Promise.resolve(), close: () => Promise.resolve() } as unknown as NatsConnection;

let app: INestApplication | undefined;
let handle: DatabaseHandle<Record<string, unknown>> | undefined;
let created = false;
let baseUrl = "";

async function admin<T>(fn: (c: pg.Client) => Promise<T>, database = "postgres"): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl(database) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  if (!ADMIN_PASSWORD) throw new Error("PG_ADMIN_PASSWORD is not set (environment or root .env): the kit metrics test needs the Postgres admin role");
  await admin((c) => c.query(`create database "${DB_NAME}"`));
  created = true;
  await admin(async (c) => {
    await c.query(KIT_TABLES);
    // committed rows (autocommit): two pending (one stuck), one published; webhook rows: 10 min (counts), 1 min and 8 days (not)
    await c.query(
      `insert into outbox (id, subject, type, version, occurred_at, tenant_id, correlation_id, envelope, attempts, published_at) values
        (gen_random_uuid(), 'kitp7.prueba.creada.v1', 'kitp7.prueba.creada', 1, now() - interval '90 seconds', 'vijor', gen_random_uuid(), '{}', 0, null),
        (gen_random_uuid(), 'kitp7.prueba.creada.v1', 'kitp7.prueba.creada', 1, now() - interval '30 seconds', 'vijor', gen_random_uuid(), '{}', 5, null),
        (gen_random_uuid(), 'kitp7.prueba.creada.v1', 'kitp7.prueba.creada', 1, now() - interval '1 hour', 'vijor', gen_random_uuid(), '{}', 1, now())`,
    );
    await c.query(
      `insert into webhook_inbox (source, external_id, received_at, processed_at) values
        ('test', 'a', now() - interval '10 minutes', null),
        ('test', 'b', now() - interval '1 minute', null),
        ('test', 'c', now() - interval '8 days', null),
        ('test', 'd', now() - interval '10 minutes', now())`,
    );
  }, DB_NAME);

  const env = baseEnvSchema.parse({
    SERVICE_NAME: "kitp7",
    ENV_NAME: "test",
    DATABASE_URL: adminUrl(DB_NAME),
    NATS_URL: "nats://127.0.0.1:1",
    KEYCLOAK_ISSUER: "http://127.0.0.1:9/realms/vijor",
    KEYCLOAK_JWKS_URL: "http://127.0.0.1:9/never-called",
    LOG_LEVEL: "error",
  });
  handle = createDatabase(env.DATABASE_URL, {}, { max: 2 });
  const db = handle.db;

  @Module({
    controllers: [MetricsController],
    providers: [
      { provide: ENV, useValue: env },
      { provide: LOGGER, useValue: createLogger("kitp7", "error") },
      { provide: DB, useValue: db },
      { provide: NATS, useValue: closedNats },
      MetricsRegistry,
      BuiltinMetrics,
      // auth enabled: /metrics must answer without a token (@Public)
      { provide: APP_GUARD, useClass: JwtAuthGuard },
    ],
  })
  class KitMetricsTestModule {}

  app = await bootstrapService({ module: KitMetricsTestModule, env, openapi: { title: "kit metrics", description: "" }, listen: false });
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
}, 60_000);

afterAll(async () => {
  await app?.close().catch(() => undefined);
  await handle?.pool.end().catch(() => undefined);
  if (created) {
    await admin(async (c) => {
      await c.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()", [DB_NAME]);
      await c.query(`drop database if exists "${DB_NAME}"`);
    });
  }
}, 60_000);

describe("GET /metrics on a throwaway database (CONTRACT §4.4, §5.1)", () => {
  it("200 text/plain 0.0.4 with the outbox gauges of the committed rows", async () => {
    const res = await fetch(`${baseUrl}/metrics`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") ?? "";
    expect(contentType).toMatch(/^text\/plain;/);
    expect(contentType).toContain("version=0.0.4");
    const text = await res.text();
    expect(text).toMatch(/^vijor_outbox_pending 2$/m);
    expect(text).toMatch(/^vijor_outbox_stuck 1$/m);
    expect(text).toMatch(/^vijor_webhook_inbox_unprocessed 1$/m);
    expect(text).toMatch(/^vijor_db_up 1$/m);
    expect(text).toMatch(/^vijor_nats_up 0$/m);
    expect(text).toMatch(/^vijor_service_info\{env="test",service="kitp7",version="[^"]+"\} 1$/m);
    const age = Number(/^vijor_outbox_oldest_pending_age_seconds (\S+)$/m.exec(text)?.[1]);
    expect(age).toBeGreaterThanOrEqual(85);
    expect(age).toBeLessThan(600);
    expect(text).not.toContain("vijor_metrics_collect_errors_total{");
  });

  it("is outside /api: GET /api/v1/metrics → 404", async () => {
    const res = await fetch(`${baseUrl}/api/v1/metrics`);
    expect(res.status).toBe(404);
  });
});
