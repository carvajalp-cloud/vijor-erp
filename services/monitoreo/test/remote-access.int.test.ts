import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import type { CuentaCreada, PayloadOf } from "@vijor/events";
import {
  DB,
  type Database,
  ENV,
  LOGGER,
  type Logger,
  OutboxWriter,
  bootstrapService,
  loadEnv,
  outbox,
} from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, or, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentsService } from "../src/application/agents.service.js";
import { ReadModelService } from "../src/application/read-model.service.js";
import {
  AUDIT_CURSOR_KEY,
  AUDIT_INBOX_SOURCE,
  RemoteAccessService,
} from "../src/application/remote-access.service.js";
import { RmmIngestService, SYNC_KEY } from "../src/application/rmm-ingest.service.js";
import { panamaPeriod } from "../src/domain/time.js";
import * as schema from "../src/infrastructure/db/index.js";
import type { MonitoreoEnv } from "../src/infrastructure/env.js";
import type { RmmAuditEntry, RmmClient } from "../src/infrastructure/rmm.client.js";

/**
 * Phase 5 remote access log (CONTRACT §5.4, §7.3, §16.2): `/dev/rmm/sessions` → `remote_access_log` +
 * `monitoreo.acceso.registrado` once (replay → nothing), unknown agent 404, retired / cancelled agents stored without
 * event, staff `/accounts/:id/remote-access`, the real audit pull with a cursor (fake TRMM) inside `rmm-sync`, and
 * `/jobs/device-count {accountIds}`.
 */
process.env["SERVICE_NAME"] ??= "monitoreo";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["RMM_MODE"] = "simulated";
process.env["RMM_WEBHOOK_SECRET"] = "test-webhook-secret-123456";
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://monitoreo:monitoreo_dev_password@localhost:5432/vijor_monitoreo";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const RUN = Date.now().toString(36);
const PREFIX = "TEST MonAcceso ";
const testStart = new Date();
const C = uuidv7();
const X = uuidv7(); // cancelled customer
const OTHER = uuidv7(); // a second customer (device-count scope)
const rmm = (h: string) => `test-acc-${RUN}-${h}`;
const SESSION = `test-${RUN}-s1`;
const ACCESO = "monitoreo.acceso.registrado.v1";

let app: INestApplication;
let db: Database<typeof schema>;
const http = () => request(app.getHttpServer());
const saved: Record<string, unknown> = {};

async function outboxPayloads(subject: string, match: (p: Record<string, unknown>) => boolean) {
  const rows = await db.select().from(outbox).where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart)));
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).filter(match);
}
const created = (accountId: string, company: string): PayloadOf<typeof CuentaCreada> => ({
  accountId,
  company,
  ruc: `155-TEST-${RUN}`,
  dv: "00",
  billingEmail: `acceso+${RUN}@vijor.test`,
  whatsapp: "+50761120000",
  contacts: [],
  sites: [{ siteId: uuidv7(), name: "Sede principal", address: "Calle 50", onsiteCoverage: true }],
  keycloakUserIds: [],
});

async function cleanup(): Promise<void> {
  const accounts = (
    await db.select({ id: schema.accountRm.accountId }).from(schema.accountRm).where(like(schema.accountRm.company, `${PREFIX}%`))
  ).map((r) => r.id);
  const all = [...new Set([...accounts, C, X, OTHER])];
  await db.delete(schema.remoteAccessLog).where(or(like(schema.remoteAccessLog.rmmAgentId, "test-acc-%"), like(schema.remoteAccessLog.rmmSessionId, "test-%")));
  await db
    .delete(schema.webhookInbox)
    .where(and(eq(schema.webhookInbox.source, AUDIT_INBOX_SOURCE), sql`${schema.webhookInbox.payload}->>'rmmAgentId' like 'test-acc-%'`));
  await db.delete(schema.deviceCounts).where(inArray(schema.deviceCounts.accountId, all));
  await db.delete(schema.agents).where(like(schema.agents.rmmAgentId, "test-acc-%"));
  await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, all));
}

async function setting(key: string): Promise<unknown> {
  const [row] = await db.select().from(schema.monitoreoSettings).where(eq(schema.monitoreoSettings.key, key));
  return row?.value ?? null;
}
async function restore(key: string, value: unknown): Promise<void> {
  if (value === null) await db.delete(schema.monitoreoSettings).where(eq(schema.monitoreoSettings.key, key));
  else await db.update(schema.monitoreoSettings).set({ value }).where(eq(schema.monitoreoSettings.key, key));
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  await cleanup();
  saved[AUDIT_CURSOR_KEY] = await setting(AUDIT_CURSOR_KEY);
  saved[SYNC_KEY] = await setting(SYNC_KEY);
  const readModel = app.get(ReadModelService);
  const now = new Date();
  const meta = { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: now.toISOString() };
  await db.transaction(async (tx) => {
    await readModel.applyAccountCreated(tx, created(C, `${PREFIX}C ${RUN}`), meta);
    await readModel.applyAccountCreated(tx, created(X, `${PREFIX}X ${RUN}`), meta);
    await readModel.applyAccountCreated(tx, created(OTHER, `${PREFIX}Otra ${RUN}`), meta);
  });
  await db.update(schema.accountRm).set({ status: "cancelado" }).where(eq(schema.accountRm.accountId, X));
  const agent = (h: string, accountId: string | null, extra: Partial<typeof schema.agents.$inferInsert> = {}) => ({
    rmmAgentId: rmm(h),
    accountId,
    hostname: `TEST-${h}-${RUN}`,
    lastSeenAt: now,
    monitoringType: "workstation" as const,
    simulated: true,
    ...extra,
  });
  await db.insert(schema.agents).values([
    agent("C1", C),
    agent("CRET", C, { retiredAt: now }),
    agent("X1", X),
    agent("NOACC", null),
    agent("O1", OTHER),
  ]);
});

afterAll(async () => {
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await restore(AUDIT_CURSOR_KEY, saved[AUDIT_CURSOR_KEY] ?? null);
  await restore(SYNC_KEY, saved[SYNC_KEY] ?? null);
  await cleanup();
  await app.close();
});

describe("POST /dev/rmm/sessions → remote_access_log + monitoreo.acceso.registrado", () => {
  it("a session on an active customer's agent is stored once and published once", async () => {
    const at = "2026-11-07T15:30:00.000Z";
    const body = { rmmAgentId: rmm("C1"), technicianId: "tecnico1", technicianName: "Técnico Prueba", at, rmmSessionId: SESSION };
    const res = await http().post("/api/v1/dev/rmm/sessions").send(body).expect(200);
    expect(res.body).toMatchObject({ ingested: true, published: true, accessId: expect.any(String) });
    const [row] = await db.select().from(schema.remoteAccessLog).where(eq(schema.remoteAccessLog.rmmSessionId, SESSION));
    expect(row).toMatchObject({
      id: res.body.accessId,
      accountId: C,
      hostname: `TEST-C1-${RUN}`,
      technicianName: "Técnico Prueba",
      action: "sesion_remota",
      source: "simulado",
      published: true,
      tenantId: "vijor",
    });
    const events = await outboxPayloads(ACCESO, (p) => p["rmmSessionId"] === SESSION);
    expect(events).toEqual([
      {
        accountId: C,
        agentId: row!.agentId,
        hostname: `TEST-C1-${RUN}`,
        technicianId: "tecnico1",
        technicianName: "Técnico Prueba",
        action: "sesion_remota",
        at: "2026-11-07T15:30:00.000Z",
        rmmSessionId: SESSION,
      },
    ]);

    // replay of the same session id → nothing new
    const again = await http().post("/api/v1/dev/rmm/sessions").send(body).expect(200);
    expect(again.body).toEqual({ ingested: false });
    expect(await outboxPayloads(ACCESO, (p) => p["rmmSessionId"] === SESSION)).toHaveLength(1);
    expect(await db.select().from(schema.remoteAccessLog).where(eq(schema.remoteAccessLog.rmmSessionId, SESSION))).toHaveLength(1);
  });

  it("without rmmSessionId every post is a new session; commands and scripts too", async () => {
    const a = await http().post("/api/v1/dev/rmm/sessions").send({ rmmAgentId: rmm("C1"), technicianId: "tecnico2", action: "comando" }).expect(200);
    const b = await http().post("/api/v1/dev/rmm/sessions").send({ rmmAgentId: rmm("C1"), technicianId: "tecnico2", action: "script" }).expect(200);
    expect(a.body.ingested && b.body.ingested).toBe(true);
    expect(a.body.accessId).not.toBe(b.body.accessId);
    const mine = await outboxPayloads(ACCESO, (p) => p["accountId"] === C && p["technicianId"] === "tecnico2");
    expect(mine.map((p) => p["action"]).sort()).toEqual(["comando", "script"]);
  });

  it("unknown agent → 404, nothing claimed; bad body → 400", async () => {
    const res = await http().post("/api/v1/dev/rmm/sessions").send({ rmmAgentId: rmm("NADIE"), technicianId: "t", rmmSessionId: `test-${RUN}-x` }).expect(404);
    expect(res.body.detail).toBe("Equipo no encontrado");
    const [inbox] = await db.select().from(schema.webhookInbox).where(and(eq(schema.webhookInbox.source, AUDIT_INBOX_SOURCE), eq(schema.webhookInbox.externalId, `test-${RUN}-x`)));
    expect(inbox).toBeUndefined();
    await http().post("/api/v1/dev/rmm/sessions").send({ rmmAgentId: rmm("C1"), technicianId: "t", action: "borrar" }).expect(400);
  });

  it.each([
    ["a retired agent", "CRET"],
    ["an agent of a cancelled customer", "X1"],
    ["an agent of no customer", "NOACC"],
  ])("%s: stored without account and without event", async (_label, h) => {
    const sid = `test-${RUN}-${h}`;
    const res = await http().post("/api/v1/dev/rmm/sessions").send({ rmmAgentId: rmm(h), technicianId: "t", rmmSessionId: sid }).expect(200);
    expect(res.body).toMatchObject({ ingested: true, published: false });
    const [row] = await db.select().from(schema.remoteAccessLog).where(eq(schema.remoteAccessLog.rmmSessionId, sid));
    expect(row).toMatchObject({ accountId: null, published: false });
    expect(await outboxPayloads(ACCESO, (p) => p["rmmSessionId"] === sid)).toHaveLength(0);
  });
});

describe("GET /accounts/:id/remote-access (staff)", () => {
  it("lists the account's sessions newest first, never another tenant's or account's", async () => {
    await db.insert(schema.remoteAccessLog).values({
      id: uuidv7(),
      rmmSessionId: `test-${RUN}-otro-tenant`,
      accountId: C,
      rmmAgentId: rmm("C1"),
      hostname: "TEST-OTRO-TENANT",
      technicianId: "t",
      action: "sesion_remota",
      at: new Date(),
      source: "simulado",
      tenantId: "otro",
    });
    const res = await http().get(`/api/v1/accounts/${C}/remote-access`).expect(200);
    const list = res.body as { at: string; hostname: string; technicianName: string; action: string }[];
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list).toContainEqual({ at: "2026-11-07T15:30:00.000Z", hostname: `TEST-C1-${RUN}`, technicianName: "Técnico Prueba", action: "sesion_remota" });
    expect(list.some((r) => r.hostname === "TEST-OTRO-TENANT")).toBe(false);
    expect(list.some((r) => r.hostname.includes("CRET"))).toBe(false);
    const sorted = [...list].sort((a, b) => b.at.localeCompare(a.at));
    expect(list).toEqual(sorted);
    expect((await http().get(`/api/v1/accounts/${X}/remote-access`).expect(200)).body).toEqual([]);
    expect((await http().get(`/api/v1/accounts/${C}/remote-access?limit=1`).expect(200)).body).toHaveLength(1);
    // recorded for the access log
    for (let i = 0; i < 20; i++) {
      if ((await outboxPayloads("monitoreo.consulta.registrada.v1", (p) => p["accountId"] === C)).length > 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(await outboxPayloads("monitoreo.consulta.registrada.v1", (p) => p["accountId"] === C && p["resource"] === "monitoreo")).toHaveLength(1);
  });
});

describe("real mode: TRMM audit pull with a cursor (fake TRMM)", () => {
  const t1 = new Date(Date.now() - 50 * 60_000);
  const t2 = new Date(Date.now() - 40 * 60_000);
  const t3 = new Date(Date.now() - 30 * 60_000);
  const t4 = new Date(Date.now() - 20 * 60_000);
  const e = (id: string, h: string, at: Date, action: RmmAuditEntry["action"] = "sesion_remota"): RmmAuditEntry => ({
    rmmSessionId: `test-${RUN}-audit-${id}`,
    rmmAgentId: rmm(h),
    technicianId: "tecnico.real",
    action,
    at,
  });
  let answer: RmmAuditEntry[] = [];
  const asked: Date[] = [];
  const fake: RmmClient = {
    mode: "real",
    listAgents: () => Promise.resolve([]),
    listOpenAlerts: () => Promise.resolve([]),
    getAlert: () => Promise.resolve(null),
    listAuditLogs: (q) => {
      asked.push(q.since);
      return Promise.resolve(answer);
    },
  };
  const service = () =>
    new RemoteAccessService(
      db,
      app.get(OutboxWriter),
      app.get<MonitoreoEnv>(ENV),
      app.get<Logger>(LOGGER),
      fake,
      app.get(AgentsService),
      app.get(ReadModelService),
    );

  it("first pull looks back a day, stores unknown agents without event, advances the cursor; the next pull resumes there", async () => {
    await db.delete(schema.monitoreoSettings).where(eq(schema.monitoreoSettings.key, AUDIT_CURSOR_KEY));
    const svc = service();
    const now = new Date();
    answer = [e("1", "C1", t1), e("2", "DESCONOCIDO", t2, "script")];
    expect(await svc.pullAudit(now)).toEqual({ pulled: 2, ingested: 2, since: t2.toISOString() });
    expect(asked[0]?.getTime()).toBe(now.getTime() - 86_400_000);
    expect((await svc.cursor())?.toISOString()).toBe(t2.toISOString());
    expect(await outboxPayloads(ACCESO, (p) => p["rmmSessionId"] === `test-${RUN}-audit-1`)).toHaveLength(1);
    const [unknown] = await db.select().from(schema.remoteAccessLog).where(eq(schema.remoteAccessLog.rmmSessionId, `test-${RUN}-audit-2`));
    expect(unknown).toMatchObject({ accountId: null, agentId: null, hostname: rmm("DESCONOCIDO"), source: "rmm", action: "script" });

    // the boundary entry comes back (inclusive cursor) and is absorbed; only the new one is ingested
    answer = [e("2", "DESCONOCIDO", t2, "script"), e("3", "C1", t3, "comando")];
    expect(await svc.pullAudit()).toEqual({ pulled: 2, ingested: 1, since: t3.toISOString() });
    expect(asked[1]?.toISOString()).toBe(t2.toISOString());
    const real = await outboxPayloads(ACCESO, (p) => p["accountId"] === C && p["technicianId"] === "tecnico.real");
    expect(real.map((p) => p["rmmSessionId"]).sort()).toEqual([`test-${RUN}-audit-1`, `test-${RUN}-audit-3`]);

    // nothing new: the cursor stays
    answer = [];
    expect(await svc.pullAudit()).toEqual({ pulled: 0, ingested: 0, since: t3.toISOString() });
  });

  it("rmm-sync runs the audit pull at its end; simulated mode never pulls", async () => {
    answer = [e("4", "C1", t4)];
    const ingest = new RmmIngestService(
      db,
      app.get(OutboxWriter),
      app.get<Logger>(LOGGER),
      fake,
      app.get(ReadModelService),
      app.get(AgentsService),
      service(),
    );
    expect(await ingest.sync()).toEqual({ mode: "real", agents: 0, alerts: 0, resolved: 0 });
    expect(await outboxPayloads(ACCESO, (p) => p["rmmSessionId"] === `test-${RUN}-audit-4`)).toHaveLength(1);
    expect(await app.get(RemoteAccessService).pullAudit()).toEqual({ pulled: 0, ingested: 0, since: null });
  });
});

describe("POST /jobs/device-count {accountIds} (§19 B8)", () => {
  it("counts only the listed account", async () => {
    const period = panamaPeriod(new Date());
    const res = await http().post("/api/v1/jobs/device-count").send({ period, accountIds: [C] }).expect(200);
    expect(res.body.period).toBe(period);
    expect(res.body.accounts).toEqual([{ accountId: C, count: 1, emitted: true }]);
    const rows = await db.select().from(schema.deviceCounts).where(inArray(schema.deviceCounts.accountId, [C, OTHER]));
    expect(rows.map((r) => r.accountId)).toEqual([C]);
  });

  it("a bad accountIds body → 400", async () => {
    await http().post("/api/v1/jobs/device-count").send({ accountIds: [] }).expect(400);
    await http().post("/api/v1/jobs/device-count").send({ accountIds: ["x"] }).expect(400);
  });
});
