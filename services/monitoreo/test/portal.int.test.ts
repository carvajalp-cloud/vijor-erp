import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import type { CuentaCreada, PayloadOf } from "@vijor/events";
import { DB, type Database, bootstrapService, encodeDevUser, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ReadModelService } from "../src/application/read-model.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 5 isolation (CONTRACT §16.2 MUST): `GET /portal/monitoring` answers only the token's account; staff, a cliente
 * without account, staff+cliente and an ERP-client header → 403 `solo_clientes`; rows of another tenant never leak;
 * `monitoreo.consulta.registrada` from `@CustomerData` (throttled) and from the backups-by-agent recorder call.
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
const PREFIX = "TEST MonPortal ";
const testStart = new Date();
const A = uuidv7();
const B = uuidv7();
const SUBJECT = "monitoreo.consulta.registrada.v1";

let app: INestApplication;
let db: Database<typeof schema>;
const http = () => request(app.getHttpServer());
const ids = { a1: uuidv7(), aRetired: uuidv7(), aOther: uuidv7(), b1: uuidv7() };

type DevUser = Parameters<typeof encodeDevUser>[0];
const as = (u: DevUser) => ({ "x-vijor-dev-user": encodeDevUser(u) });
const customer = (accountId: string, extra: Partial<DevUser> = {}) =>
  as({ sub: `test-${accountId.slice(-8)}`, name: "Cliente Prueba", roles: ["cliente"], accountId, clientId: "portal", ...extra });

async function consultas(match: (p: Record<string, unknown>) => boolean): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, SUBJECT), gte(outbox.occurredAt, testStart)));
  return rows.map((r) => (r.envelope as { payload: Record<string, unknown> }).payload).filter(match);
}
/** The recorder runs after the answer (fire and forget): poll briefly. */
async function waitConsultas(match: (p: Record<string, unknown>) => boolean, n: number) {
  for (let i = 0; i < 30; i++) {
    const found = await consultas(match);
    if (found.length >= n) return found;
    await new Promise((r) => setTimeout(r, 100));
  }
  return consultas(match);
}

const created = (accountId: string, company: string): PayloadOf<typeof CuentaCreada> => ({
  accountId,
  company,
  ruc: `155-TEST-${RUN}`,
  dv: "00",
  billingEmail: `portal+${RUN}@vijor.test`,
  whatsapp: "+50761120000",
  contacts: [],
  sites: [{ siteId: uuidv7(), name: "Sede principal", address: "Calle 50", onsiteCoverage: true }],
  keycloakUserIds: [],
});

async function cleanup(): Promise<void> {
  const accounts = (
    await db.select({ id: schema.accountRm.accountId }).from(schema.accountRm).where(like(schema.accountRm.company, `${PREFIX}%`))
  ).map((r) => r.id);
  const all = [...new Set([...accounts, A, B])];
  const agents = (await db.select({ id: schema.agents.id }).from(schema.agents).where(inArray(schema.agents.accountId, all))).map((r) => r.id);
  if (agents.length > 0) await db.delete(schema.backupStatus).where(inArray(schema.backupStatus.agentId, agents));
  await db.delete(schema.agents).where(inArray(schema.agents.accountId, all));
  await db.delete(schema.linkMonitors).where(inArray(schema.linkMonitors.accountId, all));
  await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, all));
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  await cleanup();
  const readModel = app.get(ReadModelService);
  const now = new Date();
  const meta = { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: now.toISOString() };
  await db.transaction(async (tx) => {
    await readModel.applyAccountCreated(tx, created(A, `${PREFIX}A ${RUN}`), meta);
    await readModel.applyAccountCreated(tx, created(B, `${PREFIX}B ${RUN}`), meta);
  });
  const agent = (id: string, accountId: string, hostname: string, extra: Partial<typeof schema.agents.$inferInsert> = {}) => ({
    id,
    rmmAgentId: `test-portal-${RUN}-${hostname}`,
    accountId,
    hostname: `TEST-${hostname}-${RUN}`,
    lastSeenAt: now,
    simulated: true,
    ...extra,
  });
  await db.insert(schema.agents).values([
    agent(ids.a1, A, "A1"),
    agent(ids.aRetired, A, "ARET", { retiredAt: now }),
    agent(ids.aOther, A, "AOTRO", { tenantId: "otro" }),
    agent(ids.b1, B, "B1"),
  ]);
  await db.insert(schema.backupStatus).values([
    { agentId: ids.a1, accountId: A, ok: true, lastOkAt: now, lastCheckAt: now, simulated: true },
    { agentId: ids.b1, accountId: B, ok: false, lastOkAt: null, lastCheckAt: now, simulated: true },
  ]);
  const monitor = (accountId: string, siteName: string, status: "up" | "down", extra: Partial<typeof schema.linkMonitors.$inferInsert> = {}) => ({
    accountId,
    siteId: uuidv7(),
    siteName,
    target: `http://127.0.0.1:9/${RUN}/${siteName}`,
    method: "http" as const,
    status,
    lastChangeAt: now,
    ...extra,
  });
  await db.insert(schema.linkMonitors).values([
    monitor(A, "Sede A", "up"),
    monitor(A, "Sede A inactiva", "down", { active: false }),
    monitor(A, "Sede A otro tenant", "down", { tenantId: "otro" }),
    monitor(B, "Sede B", "down"),
  ]);
});

afterAll(async () => {
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await cleanup();
  await app.close();
});

describe("GET /portal/monitoring (isolation, D3/D4)", () => {
  it("A sees only its active agents and active links of its tenant", async () => {
    const res = await http().get("/api/v1/portal/monitoring").set(customer(A)).expect(200);
    expect(res.body.simulated).toBe(true);
    expect(res.body.agents).toEqual([
      {
        rmmAgentId: `test-portal-${RUN}-A1`,
        hostname: `TEST-A1-${RUN}`,
        online: true,
        lastSeenAt: expect.any(String),
        backup: { ok: true, lastOkAt: expect.any(String) },
      },
    ]);
    expect(res.body.links).toEqual([{ siteName: "Sede A", state: "arriba", since: expect.any(String) }]);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("B1");
    expect(text).not.toContain("AOTRO");
    expect(text).not.toContain("ARET");
  });

  it("B sees only its own (failed backup, link down)", async () => {
    const res = await http().get("/api/v1/portal/monitoring").set(customer(B)).expect(200);
    expect(res.body.agents).toHaveLength(1);
    expect(res.body.agents[0]).toMatchObject({ hostname: `TEST-B1-${RUN}`, backup: { ok: false, lastOkAt: null } });
    expect(res.body.links).toEqual([{ siteName: "Sede B", state: "caido", since: expect.any(String) }]);
  });

  it("an account with nothing answers empty lists, never someone else's", async () => {
    const res = await http().get("/api/v1/portal/monitoring").set(customer(uuidv7())).expect(200);
    expect(res.body).toEqual({ simulated: true, agents: [], links: [] });
  });

  it.each([
    ["the dev admin (no header)", {}],
    ["a cliente without accountId", as({ sub: "t-noacc", roles: ["cliente"], clientId: "portal" })],
    ["admin + cliente + accountId", as({ sub: "t-adm", roles: ["admin", "cliente"], accountId: A, clientId: "portal" })],
    ["coordinador + cliente + accountId", as({ sub: "t-coo", roles: ["coordinador", "cliente"], accountId: A })],
    ["a cliente through the ERP client", as({ sub: "t-erp", roles: ["cliente"], accountId: A, clientId: "erp" })],
  ])("%s → 403 solo_clientes", async (_label, headers) => {
    const res = await http().get("/api/v1/portal/monitoring").set(headers).expect(403);
    expect(res.body.errors?.[0]?.code).toBe("solo_clientes");
    expect(JSON.stringify(res.body)).not.toContain("TEST-A1");
  });

  it("an invalid dev header → 401", async () => {
    await http().get("/api/v1/portal/monitoring").set("x-vijor-dev-user", "no-es-json").expect(401);
  });
});

describe("access log (monitoreo.consulta.registrada)", () => {
  it("the customer's two reads within 10 minutes → one entry, actor cliente / portal", async () => {
    const own = (p: Record<string, unknown>) => p["accountId"] === A && (p["actor"] as { kind: string }).kind === "cliente";
    const found = await waitConsultas(own, 1);
    await http().get("/api/v1/portal/monitoring").set(customer(A)).expect(200);
    await new Promise((r) => setTimeout(r, 300));
    const after = await consultas(own);
    expect(found).toHaveLength(1);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ resource: "monitoreo", action: "consulta", actor: { kind: "cliente", app: "portal", sub: `test-${A.slice(-8)}` } });
  });

  it("a refused request records nothing", async () => {
    expect(await consultas((p) => (p["actor"] as { sub: string }).sub === "t-erp")).toHaveLength(0);
  });

  it("staff reads filtered by account are recorded once per (actor, account, resource)", async () => {
    const staffB = (p: Record<string, unknown>) =>
      p["accountId"] === B && p["resource"] === "monitoreo" && (p["actor"] as { kind: string }).kind === "staff";
    await http().get(`/api/v1/agents?accountId=${B}`).expect(200);
    await http().get(`/api/v1/link-monitors?accountId=${B}`).expect(200);
    await http().get(`/api/v1/alerts?accountId=${B}`).expect(200);
    await http().get(`/api/v1/link-incidents?accountId=${B}`).expect(200);
    const found = await waitConsultas(staffB, 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(await consultas(staffB)).toHaveLength(1);
    expect(found[0]).toMatchObject({ actor: { kind: "staff", sub: "dev", app: "api" } });
  });

  it("GET /backups?accountId= is recorded as respaldos; ?agentId= alone with the agent's account and hostname", async () => {
    await http().get(`/api/v1/backups?accountId=${A}`).expect(200);
    const byAccount = await waitConsultas((p) => p["accountId"] === A && p["resource"] === "respaldos" && p["resourceId"] === undefined, 1);
    expect(byAccount).toHaveLength(1);
    const res = await http().get(`/api/v1/backups?agentId=${ids.b1}`).expect(200);
    expect(res.body).toHaveLength(1);
    const byAgent = await waitConsultas((p) => p["accountId"] === B && p["resource"] === "respaldos" && p["resourceId"] === ids.b1, 1);
    expect(byAgent).toHaveLength(1);
    expect(byAgent[0]).toMatchObject({ resourceLabel: `TEST-B1-${RUN}`, actor: { kind: "staff" } });
  });

  it("unfiltered staff lists are not recorded", async () => {
    const before = (await consultas(() => true)).length;
    await http().get("/api/v1/link-monitors?limit=1").expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect((await consultas(() => true)).length).toBe(before);
  });
});
