import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import type { ContratoActivado, CuentaActualizada, CuentaCreada, PayloadOf } from "@vijor/events";
import {
  DB,
  type Database,
  EventBus,
  LOGGER,
  type Logger,
  OutboxWriter,
  PG_POOL,
  bootstrapService,
  loadEnv,
  outbox,
} from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, or } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentsService } from "../src/application/agents.service.js";
import { BACKUP_LOCK_NS, BackupsService } from "../src/application/backups.service.js";
import { DevicesService } from "../src/application/device-count.service.js";
import { ReadModelService } from "../src/application/read-model.service.js";
import { RmmIngestService, SYNC_INTERNAL_ERROR, SYNC_KEY } from "../src/application/rmm-ingest.service.js";
import type { PgPoolLike } from "../src/application/support.js";
import { parseRmmWebhook } from "../src/domain/rmm-webhook.js";
import { panamaPeriod, periodEnd } from "../src/domain/time.js";
import { MONITOREO_SUBJECTS } from "../src/events/clientes.consumer.js";
import * as schema from "../src/infrastructure/db/index.js";
import { RmmApiError, type RmmAgentInfo, type RmmClient } from "../src/infrastructure/rmm.client.js";

/** CONTRACT §12.3 W1–W7: webhook, alerts, inventory, device count, backups, read models, subjects. */
process.env["SERVICE_NAME"] ??= "monitoreo";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["RMM_MODE"] = "simulated";
process.env["RMM_WEBHOOK_SECRET"] = "test-webhook-secret-123456";
delete process.env["REDIS_URL"]; // jobs disabled in tests
process.env["DATABASE_URL"] ??=
  "postgresql://monitoreo:monitoreo_dev_password@localhost:5432/vijor_monitoreo";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const SECRET = "test-webhook-secret-123456";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RUN = Date.now().toString(36);
const testStart = new Date();
const ACCOUNT = uuidv7();
const OTHER = uuidv7();
const SITE = uuidv7();
const COMPANY = `TEST Monitoreo ${RUN}, S.A.`;
const RMM_CLIENT_ID = `test-client-${RUN}`;
const RMM_AGENT = `TEST-agent-${RUN}`;
const HOST = `TEST-SRV01-${RUN}`;

let app: INestApplication;
let db: Database<typeof schema>;
let readModel: ReadModelService;
let devices: DevicesService;
let backups: BackupsService;
const http = () => request(app.getHttpServer());

type OutboxRow = typeof outbox.$inferSelect;
const payloadOf = (r: OutboxRow) => (r.envelope as { payload: Record<string, unknown> }).payload;
/** This run's outbox payloads of one subject that match (C10: by subject and payload, never "the last row"). */
async function events(
  subject: string,
  match: (p: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart)))
    .orderBy(outbox.occurredAt);
  return rows.map(payloadOf).filter(match);
}
const meta = (at = new Date()) => ({
  correlationId: uuidv7(),
  causationId: uuidv7(),
  occurredAt: at.toISOString(),
});

const accountCreated = (
  accountId: string,
  company: string,
  siteId = uuidv7(),
): PayloadOf<typeof CuentaCreada> => ({
  accountId,
  company,
  ruc: `155-TEST-${RUN}`,
  dv: "00",
  billingEmail: `monitoreo+${RUN}@vijor.test`,
  whatsapp: "+50761120000",
  contacts: [],
  sites: [{ siteId, name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }],
  keycloakUserIds: [],
});

const contract = (
  accountId: string,
  kind: "soporte" | "internet",
  sites?: string[],
  contractId = uuidv7(),
): PayloadOf<typeof ContratoActivado> => ({
  accountId,
  contractId,
  salesContractId: uuidv7(),
  kind,
  planCode: kind === "soporte" ? "negocio" : "conecta",
  users: 15,
  // owner decision 2026-11-07 (CONTRACT 12.1 amendment): Negocio includes 1 on-site visit a month
  visitsIncluded: kind === "soporte" ? 1 : 0,
  slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
  startAt: new Date(Date.now() - 86_400_000).toISOString(),
  endAt: new Date(Date.now() + 360 * 86_400_000).toISOString(),
  autoRenew: true,
  ...(sites ? { sites } : {}),
});

function webhook(
  event: "alert.failure" | "alert.resolved",
  o: {
    id: string;
    severity?: string;
    agentId?: string;
    hostname?: string;
    accountId?: string;
    clientId?: string | number;
    monitoringType?: string;
  },
) {
  const hostname = o.hostname ?? HOST;
  return {
    source: "tacticalrmm",
    event,
    alert: {
      id: o.id,
      type: "availability",
      severity: o.severity ?? "error",
      message: `${hostname} in ${COMPANY}, Sede principal is overdue.`,
      time: "2026-11-06 18:21:07.123456+00:00",
      resolved: event === "alert.resolved" ? "True" : "False",
      resolved_on: event === "alert.resolved" ? "2026-11-06 19:01:00.000001+00:00" : "None",
    },
    agent: {
      agent_id: o.agentId ?? RMM_AGENT,
      hostname,
      plat: "windows",
      monitoring_type: o.monitoringType ?? "server",
      status: "overdue",
      last_seen: "2026-11-06 18:01:07.123456+00:00",
      public_ip: "None",
      local_ips: "None",
    },
    client: { id: o.clientId ?? 424242, name: COMPANY, account_id: o.accountId ?? ACCOUNT },
    site: { id: 12, name: "Sede principal" },
    check: { id: "None", type: "None", desc: "None", more_info: "None", retcode: "None" },
  };
}
const postWebhook = (body: unknown) =>
  http()
    .post("/api/v1/webhooks/rmm")
    .set("authorization", `Bearer ${SECRET}`)
    .send(body as object);

/** Polls pg_stat_activity until another session of this database waits on a lock (≤ 5 s). */
async function someoneWaitsOnALock(): Promise<boolean> {
  const client = await app.get<PgPoolLike>(PG_POOL).connect();
  try {
    for (let i = 0; i < 50; i++) {
      const r = await client.query(
        "select count(*)::int as n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and wait_event_type = 'Lock'",
      );
      if (Number(r.rows[0]?.["n"] ?? 0) > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  } finally {
    client.release();
  }
}

/**
 * Deletes this suite's TEST rows (C10: before and after the run). Read-model accounts are matched by this suite's
 * own prefix only: other `TEST` accounts are replicas of clientes test data that arrived through events.
 */
async function cleanup(): Promise<void> {
  const accounts = (
    await db
      .select({ id: schema.accountRm.accountId })
      .from(schema.accountRm)
      .where(like(schema.accountRm.company, "TEST Monitoreo %"))
  ).map((r) => r.id);
  const agentWhere =
    accounts.length > 0
      ? or(like(schema.agents.hostname, "TEST%"), inArray(schema.agents.accountId, accounts))
      : like(schema.agents.hostname, "TEST%");
  const agents = (await db.select({ id: schema.agents.id }).from(schema.agents).where(agentWhere)).map(
    (r) => r.id,
  );
  const alertWhere = [like(schema.alerts.rmmAlertId, "test-%")];
  if (agents.length > 0) alertWhere.push(inArray(schema.alerts.agentId, agents));
  if (accounts.length > 0) alertWhere.push(inArray(schema.alerts.accountId, accounts));
  const alertIds = (
    await db
      .select({ id: schema.alerts.rmmAlertId })
      .from(schema.alerts)
      .where(or(...alertWhere))
  ).map((r) => r.id);
  const inboxIds = alertIds.flatMap((id) => [`${id}:failure`, `${id}:resolved`]);
  await db
    .delete(schema.webhookInbox)
    .where(
      and(
        eq(schema.webhookInbox.source, "rmm"),
        inboxIds.length > 0
          ? or(
              like(schema.webhookInbox.externalId, "test-%"),
              inArray(schema.webhookInbox.externalId, inboxIds),
            )
          : like(schema.webhookInbox.externalId, "test-%"),
      ),
    );
  await db.delete(schema.alerts).where(or(...alertWhere));
  if (agents.length > 0)
    await db.delete(schema.backupStatus).where(inArray(schema.backupStatus.agentId, agents));
  if (accounts.length > 0) {
    await db.delete(schema.deviceCounts).where(inArray(schema.deviceCounts.accountId, accounts));
    await db.delete(schema.linkIncidents).where(inArray(schema.linkIncidents.accountId, accounts));
    await db.delete(schema.linkMonitors).where(inArray(schema.linkMonitors.accountId, accounts));
  }
  if (agents.length > 0) await db.delete(schema.agents).where(inArray(schema.agents.id, agents));
  if (accounts.length > 0) {
    await db.delete(schema.contractRm).where(inArray(schema.contractRm.accountId, accounts));
    await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accounts));
  }
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({
    module: AppModule,
    env,
    openapi: { title: "test", description: "" },
    listen: false,
  });
  db = app.get<Database<typeof schema>>(DB);
  readModel = app.get(ReadModelService);
  devices = app.get(DevicesService);
  backups = app.get(BackupsService);
  await cleanup();
  await db.transaction(async (tx) => {
    await readModel.applyAccountCreated(tx, accountCreated(ACCOUNT, COMPANY, SITE), meta());
    await readModel.applyContractActivated(tx, contract(ACCOUNT, "soporte"), meta());
    await readModel.applyContractActivated(tx, contract(ACCOUNT, "internet", ["Sede principal"]), meta());
    await readModel.applyAccountCreated(
      tx,
      accountCreated(OTHER, `TEST Monitoreo Otra ${RUN}, S.A.`),
      meta(),
    );
  });
});

afterAll(async () => {
  // N31: nothing this run wrote leaves through the relay when the service restarts
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await cleanup();
  await app.close();
});

describe("W7 consumer registrations (C14)", () => {
  it("registers exactly the four clientes subjects of §3.1", () => {
    expect([...app.get(EventBus).subjects].sort()).toEqual([
      "clientes.contrato.activado.v1",
      "clientes.contrato.cancelado.v1",
      "clientes.cuenta.actualizada.v1",
      "clientes.cuenta.creada.v1",
    ]);
    expect([...MONITOREO_SUBJECTS].sort()).toEqual([...app.get(EventBus).subjects].sort());
  });
});

describe("read models from clientes (F13.3, N21)", () => {
  it("GET /accounts lists the account with its internet site, unmonitored", async () => {
    const res = await http().get("/api/v1/accounts").expect(200);
    const mine = (res.body as { accountId: string }[]).find((a) => a.accountId === ACCOUNT);
    expect(mine).toMatchObject({
      company: COMPANY,
      status: "activo",
      rmmClientId: null,
      sites: [{ siteId: SITE, name: "Sede principal", address: "Calle 50, San Francisco" }],
      internetSites: ["Sede principal"],
      unmonitoredInternetSites: ["Sede principal"],
      agents: 0,
      openAlerts: 0,
      linkMonitors: 0,
    });
    const status = await http().get("/api/v1/status").expect(200);
    expect(status.body).toMatchObject({
      mode: "simulated",
      envName: "test",
      devTools: true,
      jobsEnabled: false,
    });
    expect(status.body.unmonitoredInternetSites).toContainEqual({
      accountId: ACCOUNT,
      company: COMPANY,
      site: "Sede principal",
    });
  });

  it("an older replayed event never overwrites newer state", async () => {
    const older = new Date(Date.now() - 3_600_000);
    const r = await db.transaction((tx) =>
      readModel.applyAccountCreated(
        tx,
        accountCreated(ACCOUNT, "TEST Monitoreo nombre viejo, S.A.", SITE),
        meta(older),
      ),
    );
    expect(r.applied).toBe(false);
    expect((await readModel.account(db, ACCOUNT))?.company).toBe(COMPANY);
  });

  it("a cancelled contract is never revived by contrato.activado; cuenta.actualizada upserts status and contracts", async () => {
    const c2 = uuidv7();
    const c3 = uuidv7();
    const t0 = Date.now();
    await db.transaction(async (tx) => {
      await readModel.applyContractActivated(
        tx,
        contract(OTHER, "internet", ["Sede principal"], c2),
        meta(new Date(t0 - 2000)),
      );
      await readModel.applyContractCancelled(
        tx,
        {
          accountId: OTHER,
          contractId: c2,
          kind: "internet",
          cancelledAt: new Date(t0 - 1000).toISOString(),
          effectiveAt: new Date(t0 - 1000).toISOString(),
          withinGuarantee: true,
        },
        meta(new Date(t0 - 1000)),
      );
      // a replayed activation (older) and even a newer one: the row stays cancelled
      await readModel.applyContractActivated(
        tx,
        contract(OTHER, "internet", ["Sede principal"], c2),
        meta(new Date(t0 - 2000)),
      );
      await readModel.applyContractActivated(
        tx,
        contract(OTHER, "internet", ["Sede principal"], c2),
        meta(new Date(t0)),
      );
    });
    const [row] = await db.select().from(schema.contractRm).where(eq(schema.contractRm.contractId, c2));
    expect(row).toMatchObject({ status: "cancelado", sites: ["Sede principal"] });
    expect(row?.effectiveEndAt?.getTime()).toBe(t0 - 1000);

    const snapshot: PayloadOf<typeof CuentaActualizada> = {
      ...accountCreated(OTHER, `TEST Monitoreo Otra ${RUN}, S.A.`),
      status: "suspendido",
      contracts: [
        {
          contractId: c3,
          salesContractId: uuidv7(),
          number: "CON-2026-0999",
          kind: "internet",
          planCode: "conecta",
          planName: "Conecta",
          users: 0,
          visitsIncluded: 0,
          slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
          sites: ["Bodega"],
          startAt: new Date(t0 - 86_400_000).toISOString(),
          endAt: new Date(t0 + 86_400_000 * 300).toISOString(),
          status: "activo",
        },
      ],
      reason: "republish",
    };
    const r = await db.transaction((tx) => readModel.applyAccountUpdated(tx, snapshot, meta()));
    expect(r).toEqual({ applied: true, contracts: 1 });
    expect((await readModel.account(db, OTHER))?.status).toBe("suspendido");
    const [c3row] = await db.select().from(schema.contractRm).where(eq(schema.contractRm.contractId, c3));
    expect(c3row).toMatchObject({ accountId: OTHER, kind: "internet", status: "activo", sites: ["Bodega"] });
    // a suspended account needs no monitor: it is not in /status.unmonitoredInternetSites
    const status = await http().get("/api/v1/status").expect(200);
    expect(
      (status.body.unmonitoredInternetSites as { accountId: string }[]).some((s) => s.accountId === OTHER),
    ).toBe(false);
  });
});

describe("RMM client mapping (PUT /accounts/:id/rmm)", () => {
  it("maps a TRMM client to one account only", async () => {
    const ok = await http()
      .put(`/api/v1/accounts/${ACCOUNT}/rmm`)
      .send({ rmmClientId: RMM_CLIENT_ID })
      .expect(200);
    expect(ok.body).toMatchObject({ accountId: ACCOUNT, rmmClientId: RMM_CLIENT_ID });
    const taken = await http()
      .put(`/api/v1/accounts/${OTHER}/rmm`)
      .send({ rmmClientId: RMM_CLIENT_ID })
      .expect(409);
    expect(taken.body.errors[0].code).toBe("rmm_client_taken");
    const unknown = await http()
      .put(`/api/v1/accounts/${uuidv7()}/rmm`)
      .send({ rmmClientId: "x" })
      .expect(409);
    expect(unknown.body.errors[0].code).toBe("account_not_synced");
  });
});

describe("W1 webhook (REQ-13)", () => {
  const id = `test-${RUN}-1`;
  let ticketId: string;

  it("the §3.5 body twice → one alert, one alerta.critica with the pre-allocated ticketId; the 2nd is a duplicate", async () => {
    const r1 = await postWebhook(webhook("alert.failure", { id })).expect(200);
    expect(r1.body).toMatchObject({ duplicate: false, event: "alert.failure", alertId: id });
    expect(r1.body.ticketId).toMatch(UUID);
    ticketId = r1.body.ticketId as string;
    const r2 = await postWebhook(webhook("alert.failure", { id })).expect(200);
    expect(r2.body).toEqual({ duplicate: true, event: "alert.failure", alertId: id, ticketId });

    const rows = await db.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      severity: "critical",
      kind: "availability",
      accountId: ACCOUNT,
      ticketRef: ticketId,
      simulated: false,
    });
    const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.rmmAgentId, RMM_AGENT));
    expect(agent).toMatchObject({
      hostname: HOST,
      accountId: null,
      monitoringType: "server",
      countedForBilling: false,
    });

    const critical = await events("monitoreo.alerta.critica.v1", (p) => p["alertId"] === id);
    expect(critical).toHaveLength(1);
    expect(critical[0]).toMatchObject({
      ticketId,
      accountId: ACCOUNT,
      agentId: agent!.id,
      rmmAgentId: RMM_AGENT,
      hostname: HOST,
      siteName: "Sede principal",
      kind: "availability",
      severity: "critical",
      at: "2026-11-06T18:21:07.123Z",
      simulated: false,
    });
  });

  it("401 without the secret or with a wrong one; 400 for a non-object body or one without agent_id", async () => {
    await http()
      .post("/api/v1/webhooks/rmm")
      .send(webhook("alert.failure", { id: `test-${RUN}-x` }))
      .expect(401);
    await http()
      .post("/api/v1/webhooks/rmm")
      .set("authorization", "Bearer test-webhook-secret-654321")
      .send(webhook("alert.failure", { id: `test-${RUN}-x` }))
      .expect(401);
    await http().post("/api/v1/webhooks/rmm").set("authorization", "Bearer short").send({}).expect(401);
    await http()
      .post("/api/v1/webhooks/rmm")
      .set("authorization", `Bearer ${SECRET}`)
      .set("content-type", "application/json")
      .send('"hola"')
      .expect(400);
    await postWebhook([1, 2]).expect(400);
    const noAgent = webhook("alert.failure", { id: `test-${RUN}-y`, agentId: "None" });
    const bad = await postWebhook(noAgent).expect(400);
    expect(bad.body.errors[0].code).toBe("missing_agent_id");
    expect(
      await db
        .select()
        .from(schema.alerts)
        .where(eq(schema.alerts.rmmAlertId, `test-${RUN}-y`)),
    ).toHaveLength(0);
  });

  it("W3 resolved → one alerta.resuelta with the same ticketId; a repeat is a duplicate", async () => {
    const r = await postWebhook(webhook("alert.resolved", { id })).expect(200);
    expect(r.body).toEqual({ duplicate: false, event: "alert.resolved", alertId: id, ticketId });
    const again = await postWebhook(webhook("alert.resolved", { id })).expect(200);
    expect(again.body).toMatchObject({ duplicate: true, ticketId });
    const resolved = await events("monitoreo.alerta.resuelta.v1", (p) => p["alertId"] === id);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      ticketId,
      accountId: ACCOUNT,
      hostname: HOST,
      resolvedAt: "2026-11-06T19:01:00.000Z",
      resolvedBy: "rmm",
      simulated: false,
    });
    const [row] = await db.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, id));
    expect(row?.resolvedAt?.toISOString()).toBe("2026-11-06T19:01:00.000Z");
    expect(row?.resolvedEmittedAt).not.toBeNull();
    const list = await http().get(`/api/v1/alerts?ticketId=${ticketId}`).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      rmmAlertId: id,
      hostname: HOST,
      resolvedAt: "2026-11-06T19:01:00.000Z",
    });
  });
});

describe("W2 alerts without a ticket (N14)", () => {
  it("a warning is stored without an event", async () => {
    const id = `test-${RUN}-warn`;
    const r = await postWebhook(webhook("alert.failure", { id, severity: "warning" })).expect(200);
    expect(r.body).toEqual({ duplicate: false, event: "alert.failure", alertId: id });
    const [row] = await db.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, id));
    expect(row).toMatchObject({ severity: "warning", ticketRef: null, accountId: ACCOUNT });
    expect(await events("monitoreo.alerta.critica.v1", (p) => p["alertId"] === id)).toHaveLength(0);
  });

  it("an alert of an unknown account is stored unmapped (no ticket even when critical)", async () => {
    const id = `test-${RUN}-lost`;
    const r = await postWebhook(
      webhook("alert.failure", {
        id,
        agentId: `TEST-agent-${RUN}-lost`,
        hostname: `TEST-PC-LOST-${RUN}`,
        accountId: "None",
        clientId: 999_999_999,
        monitoringType: "workstation",
      }),
    ).expect(200);
    expect(r.body.ticketId).toBeUndefined();
    const [row] = await db.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, id));
    expect(row).toMatchObject({ severity: "critical", accountId: null, ticketRef: null });
    const unmapped = await http().get("/api/v1/alerts?unmapped=true&limit=500").expect(200);
    expect((unmapped.body as { rmmAlertId: string }[]).map((a) => a.rmmAlertId)).toContain(id);
    // the ERP "Alertas sin cliente" panel: exactly its query, with the content-type its api() always sends
    const panel = await http()
      .get("/api/v1/alerts?unmapped=true&open=true&limit=50")
      .set("content-type", "application/json")
      .expect(200);
    const rows = panel.body as { accountId: string | null; resolvedAt: string | null }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(50);
    expect(rows.every((a) => a.accountId === null && a.resolvedAt === null)).toBe(true);
    const agents = await http().get("/api/v1/agents?unmapped=true&limit=500").expect(200);
    expect((agents.body as { hostname: string }[]).map((a) => a.hostname)).toContain(`TEST-PC-LOST-${RUN}`);
  });

  it("the account chain falls back to the RMM client mapping (F9.4 step 3)", async () => {
    const id = `test-${RUN}-mapped`;
    await postWebhook(
      webhook("alert.failure", {
        id,
        agentId: `TEST-agent-${RUN}-map`,
        hostname: `TEST-MAP-${RUN}`,
        accountId: "None",
        clientId: RMM_CLIENT_ID,
        severity: "info",
      }),
    ).expect(200);
    const [row] = await db.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, id));
    expect(row).toMatchObject({ severity: "info", accountId: ACCOUNT, ticketRef: null });
  });
});

describe("a resolution racing the uncommitted failure of the same alert (C5, F9.6)", () => {
  it("waits for the failure to commit, then resolves that alert and emits alerta.resuelta once", async () => {
    const id = `test-${RUN}-race`;
    const ingest = app.get(RmmIngestService);
    const parse = (body: unknown) => {
      const r = parseRmmWebhook(body);
      if (!r.ok) throw new Error(r.error);
      return r.value;
    };
    const failureBody = webhook("alert.failure", { id });
    const resolvedBody = webhook("alert.resolved", { id });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ingested!: () => void;
    const failureIn = new Promise<void>((resolve) => {
      ingested = resolve;
    });
    // the failure is ingested and its transaction stays open (TRMM posts failure and resolved back to back)
    const failure = db.transaction(async (tx) => {
      const r = await ingest.handle(tx, parse(failureBody), { simulated: false, raw: failureBody });
      ingested();
      await held;
      return r;
    });
    await failureIn;
    const resolved = db.transaction((tx) =>
      ingest.handle(tx, parse(resolvedBody), { simulated: false, raw: resolvedBody }),
    );
    // the resolution is blocked on the failure's uncommitted alert row before the failure commits
    const waited = await someoneWaitsOnALock();
    release();
    const [f, r] = await Promise.all([failure, resolved]);
    expect(waited).toBe(true);
    expect(f.ticketId).toMatch(UUID);
    expect(r).toEqual({ duplicate: false, event: "alert.resolved", alertId: id, ticketId: f.ticketId });
    const [row] = await db.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, id));
    expect(row?.resolvedAt?.toISOString()).toBe("2026-11-06T19:01:00.000Z");
    expect(row?.resolvedEmittedAt).not.toBeNull();
    const done = await events("monitoreo.alerta.resuelta.v1", (p) => p["alertId"] === id);
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ ticketId: f.ticketId, accountId: ACCOUNT, resolvedBy: "rmm" });
  });
});

describe("W4–W6 simulator, inventory, device count and backups", () => {
  let server: { id: string; rmmAgentId: string };
  const pcs = [1, 2, 3].map((n) => `TEST-PC${n}-${RUN}`);

  it("W4 dev agents → one inventario.actualizado; the same snapshot again → none (REQ-12)", async () => {
    const body = {
      accountId: ACCOUNT,
      agents: [
        { hostname: pcs[0], os: "Windows 11 Pro", serial: `SN-${RUN}-1` },
        { hostname: pcs[1] },
        { hostname: pcs[2] },
        { hostname: `TEST-SRV-ARCHIVOS-${RUN}`, monitoringType: "server" },
      ],
    };
    const res = await http().post("/api/v1/dev/rmm/agents").send(body).expect(201);
    expect(res.body).toHaveLength(4);
    const views = res.body as {
      id: string;
      rmmAgentId: string;
      hostname: string;
      monitoringType: string;
      countedForBilling: boolean;
      simulated: boolean;
      company: string;
    }[];
    server = views.find((a) => a.monitoringType === "server")!;
    expect(server).toMatchObject({ countedForBilling: false, simulated: true, company: COMPANY });
    expect(views.filter((a) => a.countedForBilling)).toHaveLength(3);
    expect(server.rmmAgentId).toBe(`sim-${ACCOUNT}-test-srv-archivos-${RUN}`);

    const inventory = await events("monitoreo.inventario.actualizado.v1", (p) => p["accountId"] === ACCOUNT);
    expect(inventory).toHaveLength(1);
    expect(inventory[0]).toMatchObject({ source: "simulado" });
    const items = inventory[0]!["equipment"] as {
      hostname: string;
      type?: string;
      status: string;
      serial?: string;
    }[];
    expect(items).toHaveLength(4);
    expect(items.find((i) => i.hostname === `TEST-SRV-ARCHIVOS-${RUN}`)).toMatchObject({
      type: "servidor",
      status: "online",
    });
    expect(items.find((i) => i.hostname === pcs[0])).toMatchObject({
      type: "computadora",
      serial: `SN-${RUN}-1`,
    });

    await http().post("/api/v1/dev/rmm/agents").send(body).expect(201);
    expect(
      await events("monitoreo.inventario.actualizado.v1", (p) => p["accountId"] === ACCOUNT),
    ).toHaveLength(1);

    const unknown = await http()
      .post("/api/v1/dev/rmm/agents")
      .send({ accountId: uuidv7(), agents: [{ hostname: "TEST-PC-X" }] })
      .expect(409);
    expect(unknown.body.errors[0].code).toBe("account_not_synced");
  });

  it("accounts created in the same minute (uuidv7 ids with the same first 8 digits) keep their own simulated agents", async () => {
    const twin = `${ACCOUNT.slice(0, 8)}${uuidv7().slice(8)}`;
    await db.transaction((tx) =>
      readModel.applyAccountCreated(tx, accountCreated(twin, `TEST Monitoreo Gemela ${RUN}, S.A.`), meta()),
    );
    const before = (await events("monitoreo.inventario.actualizado.v1", (p) => p["accountId"] === ACCOUNT))
      .length;
    const res = await http()
      .post("/api/v1/dev/rmm/agents")
      .send({ accountId: twin, agents: [{ hostname: pcs[0] }] })
      .expect(201);
    expect(res.body).toEqual([
      expect.objectContaining({ accountId: twin, rmmAgentId: `sim-${twin}-test-pc1-${RUN}` }) as unknown,
    ]);
    const [mine] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.rmmAgentId, `sim-${ACCOUNT}-test-pc1-${RUN}`));
    expect(mine?.accountId).toBe(ACCOUNT);
    expect(
      (await events("monitoreo.inventario.actualizado.v1", (p) => p["accountId"] === ACCOUNT)).length,
    ).toBe(before);
  });

  it("W5 device count: 3 workstations + 1 server → 3 + event; again → no event; +17 → 20 + event (REQ-14)", async () => {
    const period = panamaPeriod(new Date());
    const first = await devices.count(period, { accountIds: [ACCOUNT] });
    expect(first.accounts).toEqual([{ accountId: ACCOUNT, count: 3, emitted: true }]);
    const again = await devices.count(period, { accountIds: [ACCOUNT] });
    expect(again.accounts).toEqual([{ accountId: ACCOUNT, count: 3, emitted: false }]);

    const more = Array.from({ length: 17 }, (_, i) => ({
      hostname: `TEST-PC-${String(i + 1).padStart(2, "0")}-${RUN}`,
    }));
    await http().post("/api/v1/dev/rmm/agents").send({ accountId: ACCOUNT, agents: more }).expect(201);
    const third = await devices.count(period, { accountIds: [ACCOUNT] });
    expect(third.accounts).toEqual([{ accountId: ACCOUNT, count: 20, emitted: true }]);

    const counts = await events(
      "monitoreo.conteo_equipos.mensual.v1",
      (p) => p["accountId"] === ACCOUNT && p["period"] === period,
    );
    expect(counts.map((p) => p["count"])).toEqual([3, 20]);
    const counted = counts[1]!["agents"] as { hostname: string; countedForBilling: boolean }[];
    expect(counted).toHaveLength(20);
    expect(counted.some((a) => a.hostname === `TEST-SRV-ARCHIVOS-${RUN}`)).toBe(false);

    const view = await http().get(`/api/v1/device-counts?accountId=${ACCOUNT}`).expect(200);
    expect(view.body).toHaveLength(1);
    expect(view.body[0]).toMatchObject({ accountId: ACCOUNT, period, count: 20 });
    await http().post("/api/v1/jobs/device-count").send({ period: "2026-13" }).expect(400);
  });

  it("W6 backups: failure → respaldo.fallido with a stable ticket; healthy clears it; unmapped counted (REQ-15)", async () => {
    const [lost] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.rmmAgentId, `TEST-agent-${RUN}-lost`));
    const failing = await http()
      .post("/api/v1/dev/rmm/backups")
      .send({
        agentId: server.id,
        ok: false,
        lastOkAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        detail: "TEST la tarea de respaldo nocturno falló",
      })
      .expect(200);
    expect(failing.body).toMatchObject({
      agentId: server.id,
      ok: false,
      failing: true,
      consecutiveFailures: 0,
      failureTicketRef: null,
    });
    await http().post("/api/v1/dev/rmm/backups").send({ agentId: lost!.id, ok: true }).expect(200);

    const agentIds = [server.id, lost!.id];
    const r1 = await backups.check({ manual: true, agentIds });
    expect(r1).toMatchObject({ checked: 1, failing: 1, unmapped: 1 });
    expect(r1.events).toEqual([{ agentId: server.id, ticketId: expect.stringMatching(UUID) as unknown }]);
    const ticketId = r1.events[0]!.ticketId;
    const f1 = await events("monitoreo.respaldo.fallido.v1", (p) => p["checkId"] === r1.checkId);
    expect(f1).toHaveLength(1);
    expect(f1[0]).toMatchObject({
      ticketId,
      accountId: ACCOUNT,
      agentId: server.id,
      rmmAgentId: server.rmmAgentId,
      consecutiveFailures: 1,
      maxAgeHours: 36,
      detail: "TEST la tarea de respaldo nocturno falló",
    });
    const estado = await events("monitoreo.respaldo.estado.v1", (p) => p["accountId"] === ACCOUNT);
    expect(estado).toHaveLength(1);
    expect(estado[0]!["devices"]).toEqual([
      expect.objectContaining({ agentId: server.id, ok: false }) as unknown,
    ]);

    const r2 = await backups.check({ manual: true, agentIds });
    expect(r2.events).toEqual([{ agentId: server.id, ticketId }]);
    const f2 = await events("monitoreo.respaldo.fallido.v1", (p) => p["checkId"] === r2.checkId);
    expect(f2[0]).toMatchObject({ ticketId, consecutiveFailures: 2 });

    await http().post("/api/v1/dev/rmm/backups").send({ agentId: server.id, ok: true }).expect(200);
    const r3 = await backups.check({ manual: true, agentIds });
    expect(r3).toMatchObject({ checked: 1, failing: 0, events: [] });
    const view = await http().get(`/api/v1/backups?agentId=${server.id}`).expect(200);
    expect(view.body).toEqual([
      expect.objectContaining({
        ok: true,
        failing: false,
        consecutiveFailures: 0,
        failureTicketRef: null,
      }) as unknown,
    ]);
  });

  it("a manual check waits for a concurrent run instead of answering busy; scheduled runs skip (F10.2)", async () => {
    const holder = await app.get<PgPoolLike>(PG_POOL).connect();
    await holder.query(`select pg_advisory_lock(${BACKUP_LOCK_NS}, 1)`);
    try {
      // a scheduled run never waits (and claims no job_runs row while another run holds the lock)
      expect(await backups.check({ manual: false, agentIds: [] })).toMatchObject({
        skipped: "busy",
        checked: 0,
      });
      // a manual run whose wait ends before the other run does answers busy
      expect(await backups.check({ manual: true, agentIds: [], waitMs: 250 })).toMatchObject({
        skipped: "busy",
      });
      // the ERP button and the demo: the manual run waits for the other run, then runs
      const manual = backups.check({ manual: true, agentIds: [] });
      await new Promise((resolve) => setTimeout(resolve, 400));
      await holder.query(`select pg_advisory_unlock(${BACKUP_LOCK_NS}, 1)`);
      const r = await manual;
      expect(r.skipped).toBeUndefined();
      expect(r).toMatchObject({ checked: 0, failing: 0, unmapped: 0, events: [] });
    } finally {
      await holder.query("select pg_advisory_unlock_all()").catch(() => undefined);
      holder.release();
    }
  });

  it("simulated critical alert → ticket; resolving twice → the second is a duplicate (N13)", async () => {
    const res = await http()
      .post("/api/v1/dev/rmm/alerts")
      .send({
        rmmAgentId: server.rmmAgentId,
        severity: "critical",
        kind: "availability",
        message: "TEST servidor dejó de reportar",
      })
      .expect(201);
    expect(res.body).toMatchObject({ duplicate: false });
    expect(res.body.alertId).toMatch(/^sim-\d+-\d{3}$/);
    expect(res.body.ticketId).toMatch(UUID);
    const alertId = res.body.alertId as string;
    const critical = await events("monitoreo.alerta.critica.v1", (p) => p["alertId"] === alertId);
    expect(critical).toHaveLength(1);
    expect(critical[0]).toMatchObject({
      ticketId: res.body.ticketId,
      accountId: ACCOUNT,
      agentId: server.id,
      simulated: true,
      kind: "availability",
    });

    // exactly the ERP's "Resolver alerta": the RMM alert id URL-encoded, no body, content-type application/json
    const r1 = await http()
      .post(`/api/v1/dev/rmm/alerts/${encodeURIComponent(alertId)}/resolve`)
      .set("content-type", "application/json")
      .expect(200);
    expect(r1.body).toEqual({ alertId, duplicate: false, ticketId: res.body.ticketId });
    const r2 = await http().post(`/api/v1/dev/rmm/alerts/${alertId}/resolve`).expect(200);
    expect(r2.body).toMatchObject({ alertId, duplicate: true });
    const resolved = await events("monitoreo.alerta.resuelta.v1", (p) => p["alertId"] === alertId);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ simulated: true, resolvedBy: "rmm" });
    await http().post("/api/v1/dev/rmm/alerts/sim-no-existe/resolve").expect(404);
    await http()
      .post("/api/v1/dev/rmm/alerts")
      .send({ agentId: uuidv7(), severity: "critical", message: "TEST no existe" })
      .expect(404);
  });

  it("PATCH /agents/:id retires an agent and republishes the inventory", async () => {
    const pc = (await http().get(`/api/v1/agents?accountId=${ACCOUNT}&limit=500`).expect(200)).body.find(
      (a: { hostname: string }) => a.hostname === pcs[2],
    ) as { id: string };
    const res = await http().patch(`/api/v1/agents/${pc.id}`).send({ retired: true }).expect(200);
    expect(res.body.retiredAt).not.toBeNull();
    const inventory = await events("monitoreo.inventario.actualizado.v1", (p) => p["accountId"] === ACCOUNT);
    const last = inventory.at(-1)!["equipment"] as { agentId: string; status: string }[];
    expect(last.find((i) => i.agentId === pc.id)?.status).toBe("retirado");
    await http().patch(`/api/v1/agents/${uuidv7()}`).send({ retired: true }).expect(404);
  });

  it("GET /dev/outbox serves monitoreo.* only (N23)", async () => {
    const rows = await http()
      .get("/api/v1/dev/outbox?subject=monitoreo.alerta.critica.v1&limit=200")
      .expect(200);
    expect(
      (rows.body as { subject: string }[]).every((r) => r.subject === "monitoreo.alerta.critica.v1"),
    ).toBe(true);
    expect(
      (rows.body as { payload: { accountId?: string } }[]).some((r) => r.payload.accountId === ACCOUNT),
    ).toBe(true);
    await http().get("/api/v1/dev/outbox?subject=clientes.cuenta.creada.v1").expect(403);
  });
});

describe("device-count catch-up (C6): a month counted while in progress is counted again once it ends", () => {
  const CONTEO = uuidv7();
  const IGUAL = uuidv7();
  const period = panamaPeriod(new Date());
  const end = periodEnd(period);
  /** Seen within the last DEVICE_ACTIVE_DAYS of the month whatever today's date (N15). */
  const lastSeenAt = new Date(end.getTime() - 3_600_000).toISOString();
  /** An hour after the month ended (the day-1 cron at 06:00 Panamá has not run, or never runs without Redis). */
  const after = new Date(end.getTime() + 3_600_000);
  const later = new Date(after.getTime() + 3_600_000);
  const row = async (accountId: string) =>
    (
      await db
        .select()
        .from(schema.deviceCounts)
        .where(and(eq(schema.deviceCounts.accountId, accountId), eq(schema.deviceCounts.period, period)))
    )[0];
  const simulate = (accountId: string, hostname: string) =>
    http()
      .post("/api/v1/dev/rmm/agents")
      .send({ accountId, agents: [{ hostname, lastSeenAt }] })
      .expect(201);

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await readModel.applyAccountCreated(
        tx,
        accountCreated(CONTEO, `TEST Monitoreo Conteo ${RUN}, S.A.`),
        meta(),
      );
      await readModel.applyAccountCreated(
        tx,
        accountCreated(IGUAL, `TEST Monitoreo Conteo Igual ${RUN}, S.A.`),
        meta(),
      );
    });
  });

  it("the hourly catch-up counts the ended month over its whole window, once, without the day-1 cron", async () => {
    await simulate(CONTEO, `TEST-CONTEO1-${RUN}`);
    // the ERP's "Contar equipos" with "mes en curso" (or the demo): window_end = now
    expect((await devices.count(period, { accountIds: [CONTEO] })).accounts).toEqual([
      { accountId: CONTEO, count: 1, emitted: true },
    ]);
    const partial = (await row(CONTEO))!;
    expect(partial.windowEnd.getTime()).toBeLessThan(end.getTime());
    // installed later in the month
    await simulate(CONTEO, `TEST-CONTEO2-${RUN}`);
    expect(await devices.catchUp(after, { accountIds: [CONTEO] })).toEqual({
      period,
      accounts: [{ accountId: CONTEO, count: 2, emitted: true }],
    });
    const full = (await row(CONTEO))!;
    expect(full.count).toBe(2);
    expect(full.windowEnd.toISOString()).toBe(end.toISOString());
    // complete now: the next hourly runs leave it alone
    expect(await devices.catchUp(later, { accountIds: [CONTEO] })).toEqual({ period, accounts: [] });
    const sent = await events(
      "monitoreo.conteo_equipos.mensual.v1",
      (p) => p["accountId"] === CONTEO && p["period"] === period,
    );
    expect(sent.map((p) => [p["count"], p["windowEnd"]])).toEqual([
      [1, partial.windowEnd.toISOString()],
      [2, end.toISOString()],
    ]);
  });

  it("an unchanged count only moves window_end to the month's end, without an event, and is not selected again", async () => {
    await simulate(IGUAL, `TEST-IGUAL1-${RUN}`);
    expect((await devices.count(period, { accountIds: [IGUAL] })).accounts).toEqual([
      { accountId: IGUAL, count: 1, emitted: true },
    ]);
    expect(await devices.catchUp(after, { accountIds: [IGUAL] })).toEqual({
      period,
      accounts: [{ accountId: IGUAL, count: 1, emitted: false }],
    });
    const full = (await row(IGUAL))!;
    expect(full.windowEnd.toISOString()).toBe(end.toISOString());
    expect(full.computedAt.toISOString()).toBe(after.toISOString());
    expect(await devices.catchUp(later, { accountIds: [IGUAL] })).toEqual({ period, accounts: [] });
    expect(await events("monitoreo.conteo_equipos.mensual.v1", (p) => p["accountId"] === IGUAL)).toHaveLength(
      1,
    );
  });
});

describe("real-mode reconciliation (F9.8) against a fake Tactical RMM", () => {
  const real1 = `TEST-real-${RUN}-1`;
  const real2 = `TEST-real-${RUN}-2`;
  const gone = `TEST-real-${RUN}-gone`;
  const openId = `test-${RUN}-open`;
  /** The W2 warning: unresolved, older than 10 min and absent from TRMM's open list. */
  const staleId = `test-${RUN}-warn`;
  let listed: RmmAgentInfo[] = [];
  let failWith: Error | null = null;
  let savedSync: unknown = null;
  const fake: RmmClient = {
    mode: "real",
    listAgents: () => (failWith ? Promise.reject(failWith) : Promise.resolve(listed)),
    listOpenAlerts: () =>
      Promise.resolve([
        {
          id: openId,
          rmmAgentId: real1,
          severity: "critical",
          type: "availability",
          message: "TEST equipo sin reportar",
          time: new Date(Date.now() - 60_000),
        },
      ]),
    getAlert: (id) => Promise.resolve(id === staleId ? { id, resolved: true, resolvedOn: new Date() } : null),
    listAuditLogs: () => Promise.resolve([]), // Phase 5: no remote sessions in this suite
  };
  const info = (rmmAgentId: string, hostname: string, extra: Partial<RmmAgentInfo> = {}): RmmAgentInfo => ({
    rmmAgentId,
    hostname,
    status: "online",
    clientId: RMM_CLIENT_ID, // mapped to ACCOUNT by PUT /accounts/:id/rmm above
    monitoringType: "workstation",
    lastSeenAt: new Date(),
    ...extra,
  });
  const realIngest = () =>
    new RmmIngestService(
      db,
      app.get(OutboxWriter),
      app.get<Logger>(LOGGER),
      fake,
      readModel,
      app.get(AgentsService),
    );

  beforeAll(async () => {
    const [row] = await db
      .select()
      .from(schema.monitoreoSettings)
      .where(eq(schema.monitoreoSettings.key, SYNC_KEY));
    savedSync = row?.value ?? null;
  });

  afterAll(async () => {
    if (savedSync === null) {
      await db.delete(schema.monitoreoSettings).where(eq(schema.monitoreoSettings.key, SYNC_KEY));
    } else {
      await db
        .update(schema.monitoreoSettings)
        .set({ value: savedSync })
        .where(eq(schema.monitoreoSettings.key, SYNC_KEY));
    }
  });

  it("maps agents, stores backups, ingests missed alerts and resolutions, retires uninstalled agents", async () => {
    const ingest = realIngest();
    listed = [
      info(real1, `TEST-REAL1-${RUN}`, {
        backup: { ok: false, lastOkAt: new Date(Date.now() - 2 * 86_400_000) },
      }),
      info(real2, `TEST-REAL2-${RUN}`, {
        accountId: ACCOUNT,
        clientId: `test-other-${RUN}`,
        monitoringType: "server",
      }),
      info(gone, `TEST-GONE-${RUN}`),
    ];
    const inventoryAtStart = (
      await events("monitoreo.inventario.actualizado.v1", (p) => p["accountId"] === ACCOUNT)
    ).length;
    expect(await ingest.sync()).toEqual({ mode: "real", agents: 3, alerts: 1, resolved: 1 });

    const rows = await db
      .select()
      .from(schema.agents)
      .where(inArray(schema.agents.rmmAgentId, [real1, real2, gone]));
    expect(rows).toHaveLength(3);
    expect(rows.every((a) => a.accountId === ACCOUNT && !a.simulated && a.retiredAt === null)).toBe(true);
    expect(rows.find((a) => a.rmmAgentId === real2)?.countedForBilling).toBe(false);
    const agent1 = rows.find((a) => a.rmmAgentId === real1)!;
    const [backup] = await db
      .select()
      .from(schema.backupStatus)
      .where(eq(schema.backupStatus.agentId, agent1.id));
    expect(backup).toMatchObject({ ok: false, simulated: false, accountId: ACCOUNT });
    const critical = await events("monitoreo.alerta.critica.v1", (p) => p["alertId"] === openId);
    expect(critical).toHaveLength(1);
    expect(critical[0]).toMatchObject({
      accountId: ACCOUNT,
      agentId: agent1.id,
      rmmAgentId: real1,
      simulated: false,
    });
    const [stale] = await db.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, staleId));
    expect(stale?.resolvedAt).not.toBeNull();
    expect(await ingest.syncError()).toBeNull();
    const afterFirst = await events("monitoreo.inventario.actualizado.v1", (p) => p["accountId"] === ACCOUNT);
    expect(afterFirst).toHaveLength(inventoryAtStart + 1);
    expect(afterFirst.at(-1)).toMatchObject({ source: "rmm" });

    // TRMM no longer lists `gone` but still lists another agent of its client: uninstalled → retired
    listed = listed.filter((a) => a.rmmAgentId !== gone);
    expect(await ingest.sync()).toEqual({ mode: "real", agents: 2, alerts: 0, resolved: 0 });
    const [goneRow] = await db.select().from(schema.agents).where(eq(schema.agents.rmmAgentId, gone));
    expect(goneRow?.retiredAt).not.toBeNull();
    const afterSecond = await events(
      "monitoreo.inventario.actualizado.v1",
      (p) => p["accountId"] === ACCOUNT,
    );
    expect(afterSecond).toHaveLength(inventoryAtStart + 2);
    const items = afterSecond.at(-1)!["equipment"] as { rmmAgentId: string; status: string }[];
    expect(items.find((i) => i.rmmAgentId === gone)?.status).toBe("retirado");
    expect(items.find((i) => i.rmmAgentId === real1)?.status).toBe("online");
  });

  it("an API failure is recorded for /status.rmmSyncError and rethrown", async () => {
    const ingest = realIngest();
    const spanish = "Tactical RMM rechazó la clave de API (HTTP 401 en GET /agents/); revisa RMM_API_KEY";
    failWith = new RmmApiError(401, "/agents/", spanish);
    await expect(ingest.sync()).rejects.toBeInstanceOf(RmmApiError);
    expect(await ingest.syncError()).toBe(spanish);
    failWith = null;
  });

  it("any other failure stores a Spanish internal-error text, never the raw (English) message", async () => {
    const ingest = realIngest();
    failWith = new Error("Connection terminated unexpectedly");
    await expect(ingest.sync()).rejects.toThrow("Connection terminated unexpectedly");
    expect(await ingest.syncError()).toBe(SYNC_INTERNAL_ERROR);
    failWith = null;
    expect(await ingest.sync()).toMatchObject({ mode: "real" });
    expect(await ingest.syncError()).toBeNull();
  });

  it("in simulated mode rmm-sync answers zeros", async () => {
    const res = await http().post("/api/v1/jobs/rmm-sync").expect(200);
    expect(res.body).toEqual({ mode: "simulated", agents: 0, alerts: 0, resolved: 0 });
  });
});

describe("the ERP's body-less requests (api() always sends content-type application/json)", () => {
  it("action POSTs and DELETE without a body are never a 400", async () => {
    const json = { "content-type": "application/json" };
    const sync = await http().post("/api/v1/jobs/rmm-sync").set(json).expect(200);
    expect(sync.body).toEqual({ mode: "simulated", agents: 0, alerts: 0, resolved: 0 });
    // "Desactivar" on a monitor that does not exist: 404, not a body error
    const gone = await http().delete(`/api/v1/link-monitors/${uuidv7()}`).set(json).expect(404);
    expect(gone.body.detail).toBe("Monitor no encontrado");
    const unknown = await http().post("/api/v1/dev/rmm/alerts/sim-0-000/resolve").set(json).expect(404);
    expect(unknown.body.detail).toBe("Alerta no encontrada");
  });
});
