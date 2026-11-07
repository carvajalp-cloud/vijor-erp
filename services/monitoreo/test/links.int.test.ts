import "reflect-metadata";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import type { INestApplication } from "@nestjs/common";
import type { ContratoActivado, CuentaActualizada, CuentaCreada, PayloadOf } from "@vijor/events";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CONTROL_KEY, LinksService } from "../src/application/links.service.js";
import { ReadModelService } from "../src/application/read-model.service.js";
import { downtimeMinutes } from "../src/domain/link.js";
import type { ProbeRunResult } from "../src/http/views.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT §12.3 L1–L5: native link probes, flap reopen, control target blindness, single runner, N36 gate (+ L6–L7);
 * amendment A1 §6.2 L6–L9 (named A1-L6…A1-L9 here): carrier claim number, account reference, > 6 h credit request.
 */
process.env["SERVICE_NAME"] ??= "monitoreo";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["RMM_MODE"] = "simulated";
process.env["RMM_WEBHOOK_SECRET"] = "test-webhook-secret-123456";
process.env["LINK_PROBE_TIMEOUT_MS"] = "1000";
process.env["LINK_FAILURE_THRESHOLD"] = "3";
process.env["LINK_RECOVERY_THRESHOLD"] = "2";
process.env["LINK_FLAP_WINDOW_MIN"] = "30";
process.env["LINK_CONTROL_BLIND_RUNS"] = "5";
process.env["LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN"] = "360";
delete process.env["REDIS_URL"]; // jobs disabled in tests
process.env["DATABASE_URL"] ??=
  "postgresql://monitoreo:monitoreo_dev_password@localhost:5432/vijor_monitoreo";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const RUN = Date.now().toString(36);
const testStart = new Date();
const ACTIVE = uuidv7();
const ENDED = uuidv7();
const CANCELLED = uuidv7();
/** The first internet contract of CANCELLED (cancelled in L6, before the customer signs again). */
const CANCELLED_CONTRACT = uuidv7();
/** L7: suspended and reactivated while its monitor counts failures or is down. */
const PAUSED = uuidv7();
const SITE = uuidv7();
const COMPANY = `TEST Enlaces ${RUN}, S.A.`;
const DEAD = "http://127.0.0.1:9/";

/** The control target and a customer router, both local (set before loadEnv, CONTRACT §4.6). */
let controlDown = false;
const control: Server = createServer((req, res) => {
  if (controlDown) {
    req.socket.destroy();
    return;
  }
  res.writeHead(200, { "content-type": "text/plain" }).end("ok");
});
const customer: Server = createServer((req, res) => {
  if (req.url === "/slow") {
    setTimeout(() => res.writeHead(200).end("ok"), 400);
    return;
  }
  res.writeHead(204).end();
});
const listen = (s: Server) =>
  new Promise<number>((resolve) => {
    s.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port));
  });
let CONTROL_URL = "";
let CUSTOMER_URL = "";

let app: INestApplication;
let db: Database<typeof schema>;
let links: LinksService;
let readModel: ReadModelService;
let savedControl: unknown = null;
const http = () => request(app.getHttpServer());
const pass = (monitorId: string): Promise<ProbeRunResult> => links.probePass({ monitorId });

type OutboxRow = typeof outbox.$inferSelect;
const payloadOf = (r: OutboxRow) => (r.envelope as { payload: Record<string, unknown> }).payload;
async function events(
  subject: string,
  match: (p: Record<string, unknown>) => boolean,
  since = testStart,
): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, since)))
    .orderBy(outbox.occurredAt);
  return rows.map(payloadOf).filter(match);
}
const meta = (at = new Date()) => ({
  correlationId: uuidv7(),
  causationId: uuidv7(),
  occurredAt: at.toISOString(),
});

const account = (accountId: string, company: string, siteId = uuidv7()): PayloadOf<typeof CuentaCreada> => ({
  accountId,
  company,
  ruc: `155-TEST-${RUN}`,
  dv: "00",
  billingEmail: `enlaces+${RUN}@vijor.test`,
  whatsapp: "+50761120001",
  contacts: [],
  sites: [{ siteId, name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }],
  keycloakUserIds: [],
});
const internet = (accountId: string, contractId = uuidv7()): PayloadOf<typeof ContratoActivado> => ({
  accountId,
  contractId,
  salesContractId: uuidv7(),
  kind: "internet",
  planCode: "conecta",
  users: 0,
  visitsIncluded: 0,
  slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
  startAt: new Date(Date.now() - 86_400_000).toISOString(),
  endAt: new Date(Date.now() + 360 * 86_400_000).toISOString(),
  autoRenew: true,
  sites: ["Sede principal"],
});
type ContractSnapshot = PayloadOf<typeof CuentaActualizada>["contracts"][number];
/** A `clientes.cuenta.actualizada` contract snapshot (CONTRACT §3.5); soporte contracts carry no sites. */
const snapshot = (
  contractId: string,
  kind: "soporte" | "internet",
  status: ContractSnapshot["status"],
  sites: string[],
  effectiveEndAt?: string,
): ContractSnapshot => ({
  contractId,
  salesContractId: uuidv7(),
  number: `CON-TEST-${RUN}`,
  kind,
  planCode: kind === "soporte" ? "negocio" : "conecta",
  planName: kind === "soporte" ? "Negocio" : "Conecta",
  users: kind === "soporte" ? 10 : 0,
  // owner decision 2026-11-07 (CONTRACT 12.1 amendment): Negocio includes 1 on-site visit a month
  visitsIncluded: kind === "soporte" ? 1 : 0,
  slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
  sites,
  startAt: new Date(Date.now() - 86_400_000).toISOString(),
  endAt: new Date(Date.now() + 360 * 86_400_000).toISOString(),
  status,
  ...(effectiveEndAt ? { effectiveEndAt } : {}),
});

/** This suite's TEST rows only (other `TEST` read-model accounts are replicas of clientes test data). */
async function cleanup(): Promise<void> {
  const accounts = (
    await db
      .select({ id: schema.accountRm.accountId })
      .from(schema.accountRm)
      .where(like(schema.accountRm.company, "TEST Enlaces %"))
  ).map((r) => r.id);
  if (accounts.length === 0) return;
  await db.delete(schema.linkIncidents).where(inArray(schema.linkIncidents.accountId, accounts));
  await db.delete(schema.linkMonitors).where(inArray(schema.linkMonitors.accountId, accounts));
  await db.delete(schema.contractRm).where(inArray(schema.contractRm.accountId, accounts));
  await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accounts));
}

async function monitorRow(id: string) {
  const [m] = await db.select().from(schema.linkMonitors).where(eq(schema.linkMonitors.id, id));
  return m!;
}
async function incidentRow(id: string) {
  const [i] = await db.select().from(schema.linkIncidents).where(eq(schema.linkIncidents.id, id));
  return i!;
}

beforeAll(async () => {
  const [controlPort, customerPort] = await Promise.all([listen(control), listen(customer)]);
  CONTROL_URL = `http://127.0.0.1:${controlPort}/`;
  CUSTOMER_URL = `http://127.0.0.1:${customerPort}/`;
  process.env["LINK_CONTROL_TARGET"] = CONTROL_URL;
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({
    module: AppModule,
    env,
    openapi: { title: "test", description: "" },
    listen: false,
  });
  db = app.get<Database<typeof schema>>(DB);
  links = app.get(LinksService);
  readModel = app.get(ReadModelService);
  const [saved] = await db
    .select()
    .from(schema.monitoreoSettings)
    .where(eq(schema.monitoreoSettings.key, CONTROL_KEY));
  savedControl = saved?.value ?? null;
  await cleanup();
  const endedContract = uuidv7();
  await db.transaction(async (tx) => {
    await readModel.applyAccountCreated(tx, account(ACTIVE, COMPANY, SITE), meta());
    await readModel.applyContractActivated(tx, internet(ACTIVE), meta());
    await readModel.applyAccountCreated(tx, account(ENDED, `TEST Enlaces Baja ${RUN}, S.A.`), meta());
    await readModel.applyContractActivated(
      tx,
      internet(ENDED, endedContract),
      meta(new Date(Date.now() - 2000)),
    );
    await readModel.applyContractCancelled(
      tx,
      {
        accountId: ENDED,
        contractId: endedContract,
        kind: "internet",
        cancelledAt: new Date(Date.now() - 60_000).toISOString(),
        effectiveAt: new Date(Date.now() - 60_000).toISOString(),
        withinGuarantee: true,
      },
      meta(new Date(Date.now() - 1000)),
    );
    await readModel.applyAccountCreated(
      tx,
      account(CANCELLED, `TEST Enlaces Cancelada ${RUN}, S.A.`),
      meta(),
    );
    await readModel.applyContractActivated(tx, internet(CANCELLED, CANCELLED_CONTRACT), meta());
  });
});

afterAll(async () => {
  // N31: nothing this run wrote leaves through the relay when the service restarts
  await db
    .update(outbox)
    .set({ publishedAt: new Date() })
    .where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await cleanup();
  // the control-target state belongs to the running service (shared dev database): put it back
  if (savedControl === null) {
    await db.delete(schema.monitoreoSettings).where(eq(schema.monitoreoSettings.key, CONTROL_KEY));
  } else {
    await db
      .update(schema.monitoreoSettings)
      .set({ value: savedControl })
      .where(eq(schema.monitoreoSettings.key, CONTROL_KEY));
  }
  await app.close();
  for (const s of [control, customer]) {
    s.closeAllConnections();
    await new Promise<void>((resolve) => {
      s.close(() => resolve());
    });
  }
});

let monitorId = "";
let incidentId = "";
let ticketRef = "";

describe("monitor validation (F11.1)", () => {
  it("rejects invalid targets, foreign sites, unknown accounts and duplicates", async () => {
    const base = { accountId: ACTIVE, siteId: SITE };
    const tcp = await http()
      .post("/api/v1/link-monitors")
      .send({ ...base, target: "router", method: "tcp" })
      .expect(400);
    expect(tcp.body.errors[0].code).toBe("invalid_target");
    const ftp = await http()
      .post("/api/v1/link-monitors")
      .send({ ...base, target: "ftp://router.test" })
      .expect(400);
    expect(ftp.body.errors[0].code).toBe("invalid_target");
    const site = await http()
      .post("/api/v1/link-monitors")
      .send({ ...base, siteId: uuidv7(), target: DEAD })
      .expect(400);
    expect(site.body.errors[0].code).toBe("site_not_in_account");
    const unknown = await http()
      .post("/api/v1/link-monitors")
      .send({ accountId: uuidv7(), siteId: SITE, target: DEAD })
      .expect(409);
    expect(unknown.body.errors[0].code).toBe("account_not_synced");
    await http()
      .post("/api/v1/link-monitors")
      .send({ ...base, target: DEAD, color: "rojo" })
      .expect(400);
  });
});

describe("L1 down after 3 failures with the control target up, recovery after 2 OKs (REQ-16)", () => {
  it("3 failing passes → enlace.caido + incident + status down + carrier_claim_sent", async () => {
    const res = await http()
      .post("/api/v1/link-monitors")
      .send({
        accountId: ACTIVE,
        siteId: SITE,
        target: DEAD,
        method: "http",
        carrierName: "TEST Operador",
        carrierEmail: "noc@operador.test",
        circuitId: `CIR-${RUN}`,
      })
      .expect(201);
    monitorId = res.body.id as string;
    expect(res.body).toMatchObject({
      accountId: ACTIVE,
      siteId: SITE,
      siteName: "Sede principal",
      target: DEAD,
      status: "unknown",
      intervalSec: 60,
      failureThreshold: 3,
      recoveryThreshold: 2,
      active: true,
      openIncident: null,
      carrier: { name: "TEST Operador", email: "noc@operador.test", phone: null, circuitId: `CIR-${RUN}` },
    });
    const dup = await http()
      .post("/api/v1/link-monitors")
      .send({ accountId: ACTIVE, siteId: SITE, target: DEAD })
      .expect(409);
    expect(dup.body.errors[0].code).toBe("monitor_exists");
    const accounts = await http().get("/api/v1/accounts").expect(200);
    expect((accounts.body as { accountId: string }[]).find((a) => a.accountId === ACTIVE)).toMatchObject({
      internetSites: ["Sede principal"],
      unmonitoredInternetSites: [],
      linkMonitors: 1,
    });

    const r1 = await pass(monitorId);
    expect(r1).toMatchObject({ controlOk: true, probed: 1 });
    expect(r1.results[0]).toMatchObject({ monitorId, outcome: "fail", status: "unknown", transition: null });
    const r2 = await pass(monitorId);
    expect(r2.results[0]).toMatchObject({ outcome: "fail", status: "unknown", transition: null });
    const r3 = await pass(monitorId);
    expect(r3.results[0]).toMatchObject({ outcome: "fail", status: "down", transition: "down" });
    incidentId = r3.results[0]!.incidentId!;
    ticketRef = r3.results[0]!.ticketRef!;
    expect(ticketRef).toMatch(/^[0-9a-f-]{36}$/);

    const down = await events("monitoreo.enlace.caido.v1", (p) => p["monitorId"] === monitorId);
    expect(down).toHaveLength(1);
    expect(down[0]).toMatchObject({
      ticketId: ticketRef,
      incidentId,
      accountId: ACTIVE,
      siteId: SITE,
      siteName: "Sede principal",
      siteAddress: "Calle 50, San Francisco",
      company: COMPANY,
      target: DEAD,
      method: "http",
      downAt: r1.at,
      consecutiveFailures: 3,
      reopened: false,
      carrier: { name: "TEST Operador", email: "noc@operador.test", circuitId: `CIR-${RUN}` },
    });
    const incident = await incidentRow(incidentId);
    expect(incident).toMatchObject({ carrierClaimSent: true, upAt: null, ticketRef, reopenedCount: 0 });
    expect(incident.downAt.toISOString()).toBe(r1.at);
    const open = await http().get(`/api/v1/link-incidents?monitorId=${monitorId}&open=true`).expect(200);
    expect(open.body).toHaveLength(1);
    const view = await http().get(`/api/v1/link-monitors?accountId=${ACTIVE}`).expect(200);
    expect(view.body[0]).toMatchObject({
      id: monitorId,
      status: "down",
      consecutiveFailures: 3,
      openIncident: { id: incidentId, ticketRef },
      // the ERP monitor table shows lastError as is: Spanish, socket code in parentheses
      lastError: "conexión rechazada (ECONNREFUSED)",
    });
  });

  it("retarget to a live server (counters and incident kept) → 2 passes → enlace.recuperado", async () => {
    const patched = await http()
      .patch(`/api/v1/link-monitors/${monitorId}`)
      .send({ target: CUSTOMER_URL })
      .expect(200);
    expect(patched.body).toMatchObject({
      target: CUSTOMER_URL,
      status: "down",
      consecutiveFailures: 3,
      openIncident: { id: incidentId },
    });
    const r4 = await pass(monitorId);
    expect(r4.results[0]).toMatchObject({ outcome: "ok", status: "down", transition: null, incidentId });
    const r5 = await pass(monitorId);
    expect(r5.results[0]).toMatchObject({
      outcome: "ok",
      status: "up",
      transition: "up",
      incidentId,
      ticketRef,
    });
    const up = await events("monitoreo.enlace.recuperado.v1", (p) => p["incidentId"] === incidentId);
    expect(up).toHaveLength(1);
    expect(up[0]).toMatchObject({
      ticketId: ticketRef,
      monitorId,
      accountId: ACTIVE,
      siteId: SITE,
      target: CUSTOMER_URL,
      upAt: r5.at,
    });
    expect(up[0]!["downtimeMin"]).toBeGreaterThanOrEqual(0);
    const incident = await incidentRow(incidentId);
    expect(incident.upAt?.toISOString()).toBe(r5.at);
    expect(incident.downtimeMin).toBeGreaterThanOrEqual(0);
  });
});

describe("L2 flapping (N19)", () => {
  it("a down within the flap window reopens the same incident and ticket with reopened: true", async () => {
    await http().patch(`/api/v1/link-monitors/${monitorId}`).send({ target: DEAD }).expect(200);
    await pass(monitorId);
    await pass(monitorId);
    const r = await pass(monitorId);
    expect(r.results[0]).toMatchObject({ transition: "down", incidentId, ticketRef });
    const down = await events("monitoreo.enlace.caido.v1", (p) => p["monitorId"] === monitorId);
    expect(down).toHaveLength(2);
    expect(down[1]).toMatchObject({ incidentId, ticketId: ticketRef, reopened: true });
    expect(await incidentRow(incidentId)).toMatchObject({ upAt: null, downtimeMin: null, reopenedCount: 1 });

    await http().patch(`/api/v1/link-monitors/${monitorId}`).send({ target: CUSTOMER_URL }).expect(200);
    await pass(monitorId);
    const back = await pass(monitorId);
    expect(back.results[0]).toMatchObject({ transition: "up", incidentId });
    expect(
      await events("monitoreo.enlace.recuperado.v1", (p) => p["incidentId"] === incidentId),
    ).toHaveLength(2);
  });
});

describe("L3 control target (N20)", () => {
  it("control down → outcomes skipped, no transition; 5 runs → sondeo.estado ok:false; then ok:true", async () => {
    const since = new Date();
    const before = await monitorRow(monitorId);
    controlDown = true;
    for (let i = 1; i <= 5; i++) {
      const r = await pass(monitorId);
      expect(r.controlOk).toBe(false);
      expect(r.results[0]).toMatchObject({ outcome: "skipped", transition: null, status: "up" });
    }
    const after = await monitorRow(monitorId);
    expect(after.lastProbeAt?.getTime()).toBe(before.lastProbeAt?.getTime());
    expect(after.consecutiveSuccesses).toBe(before.consecutiveSuccesses);
    const blind = await events(
      "monitoreo.sondeo.estado.v1",
      (p) => p["controlTarget"] === CONTROL_URL && p["ok"] === false,
      since,
    );
    expect(blind).toHaveLength(1);
    expect(blind[0]).toMatchObject({ ok: false, failedRuns: 5 });
    const status = await http().get("/api/v1/status").expect(200);
    expect(status.body).toMatchObject({
      controlTarget: CONTROL_URL,
      lastProbeControlOk: false,
      controlBlindSince: blind[0]!["since"],
    });

    controlDown = false;
    const ok = await pass(monitorId);
    expect(ok.controlOk).toBe(true);
    const restored = await events(
      "monitoreo.sondeo.estado.v1",
      (p) => p["controlTarget"] === CONTROL_URL && p["ok"] === true,
      since,
    );
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ ok: true, since: blind[0]!["since"], failedRuns: 5 });
    expect(restored[0]!["blindMinutes"]).toBeGreaterThanOrEqual(0);
    const again = await http().get("/api/v1/status").expect(200);
    expect(again.body).toMatchObject({ lastProbeControlOk: true, controlBlindSince: null });
  });
});

describe("L4 single runner (C13 lock 7320)", () => {
  it("two concurrent passes → exactly one {skipped: busy}", async () => {
    await http()
      .patch(`/api/v1/link-monitors/${monitorId}`)
      .send({ target: `${CUSTOMER_URL}slow` })
      .expect(200);
    const both = await Promise.all([pass(monitorId), pass(monitorId)]);
    expect(both.filter((r) => r.skipped === "busy")).toHaveLength(1);
    expect(both.find((r) => r.skipped === undefined)).toMatchObject({ controlOk: true, probed: 1 });
    const viaHttp = await http().post("/api/v1/jobs/link-probe").send({ monitorId }).expect(200);
    expect(viaHttp.body).toMatchObject({ controlOk: true, probed: 1 });
    await http().post("/api/v1/jobs/link-probe").send({ monitorId, extra: 1 }).expect(400);
  });
});

describe("L5 account gate (N36)", () => {
  it("monitors of an ended internet contract or of a cancelled account are not probed, nor inactive ones", async () => {
    const [endedAccount] = await db
      .select()
      .from(schema.accountRm)
      .where(eq(schema.accountRm.accountId, ENDED));
    const ended = await http()
      .post("/api/v1/link-monitors")
      .send({ accountId: ENDED, siteId: endedAccount!.sites[0]!.siteId, target: DEAD })
      .expect(201);
    expect(await pass(ended.body.id as string)).toMatchObject({ controlOk: true, probed: 0, results: [] });

    const [cancelledAccount] = await db
      .select()
      .from(schema.accountRm)
      .where(eq(schema.accountRm.accountId, CANCELLED));
    const cancelled = await http()
      .post("/api/v1/link-monitors")
      .send({ accountId: CANCELLED, siteId: cancelledAccount!.sites[0]!.siteId, target: DEAD })
      .expect(201);
    expect((await pass(cancelled.body.id as string)).probed).toBe(1);
    await db.transaction((tx) =>
      readModel.applyAccountUpdated(
        tx,
        {
          ...account(CANCELLED, `TEST Enlaces Cancelada ${RUN}, S.A.`, cancelledAccount!.sites[0]!.siteId),
          status: "cancelado",
          contracts: [],
          reason: "estado",
        },
        meta(),
      ),
    );
    expect((await pass(cancelled.body.id as string)).probed).toBe(0);

    // the ERP's "Desactivar": DELETE without a body, with the content-type its api() always sends
    const del = await http()
      .delete(`/api/v1/link-monitors/${monitorId}`)
      .set("content-type", "application/json")
      .expect(200);
    expect(del.body).toEqual({ active: false });
    expect((await pass(monitorId)).probed).toBe(0);
    await http().delete(`/api/v1/link-monitors/${uuidv7()}`).expect(404);
  });
});

describe("L6 re-signed customer (cancelado → activo through cuenta.actualizada, reason contrato_nuevo)", () => {
  it("the account and its monitors come back; sites come from the snapshot, soporte carries []", async () => {
    const company = `TEST Enlaces Cancelada ${RUN}, S.A.`;
    const before = await readModel.account(db, CANCELLED);
    expect(before?.status).toBe("cancelado"); // L5
    const siteId = before!.sites[0]!.siteId;
    const [monitor] = await db
      .select()
      .from(schema.linkMonitors)
      .where(and(eq(schema.linkMonitors.accountId, CANCELLED), eq(schema.linkMonitors.active, true)));
    expect(monitor).toBeDefined();
    // the cancellation also ended the first internet contract
    const endedAt = new Date(Date.now() - 60_000).toISOString();
    await db.transaction((tx) =>
      readModel.applyContractCancelled(
        tx,
        {
          accountId: CANCELLED,
          contractId: CANCELLED_CONTRACT,
          kind: "internet",
          cancelledAt: endedAt,
          effectiveAt: endedAt,
          withinGuarantee: false,
        },
        meta(),
      ),
    );
    expect((await pass(monitor!.id)).probed).toBe(0);

    // clientes onboard() of an existing account: contrato.activado + cuenta.actualizada {contrato_nuevo}
    const soporte = uuidv7();
    const fibra = uuidv7();
    await db.transaction(async (tx) => {
      await readModel.applyContractActivated(tx, internet(CANCELLED, fibra), meta());
      const r = await readModel.applyAccountUpdated(
        tx,
        {
          ...account(CANCELLED, company, siteId),
          status: "activo",
          contracts: [
            snapshot(CANCELLED_CONTRACT, "internet", "cancelado", ["Sede principal"], endedAt),
            snapshot(soporte, "soporte", "activo", []),
            snapshot(fibra, "internet", "activo", ["Sede principal"]),
          ],
          reason: "contrato_nuevo",
        },
        meta(),
      );
      expect(r).toEqual({ applied: true, contracts: 3 });
    });
    expect((await readModel.account(db, CANCELLED))?.status).toBe("activo");
    const rows = await db.select().from(schema.contractRm).where(eq(schema.contractRm.accountId, CANCELLED));
    expect(rows.find((c) => c.contractId === soporte)).toMatchObject({
      kind: "soporte",
      status: "activo",
      sites: [],
    });
    expect(rows.find((c) => c.contractId === fibra)).toMatchObject({
      kind: "internet",
      status: "activo",
      sites: ["Sede principal"],
    });
    expect(rows.find((c) => c.contractId === CANCELLED_CONTRACT)).toMatchObject({ status: "cancelado" });
    // N36: an active account with a running internet contract is probed again
    expect((await pass(monitor!.id)).probed).toBe(1);
    const accounts = await http().get("/api/v1/accounts").expect(200);
    expect((accounts.body as { accountId: string }[]).find((a) => a.accountId === CANCELLED)).toMatchObject({
      status: "activo",
      internetSites: ["Sede principal"],
      unmonitoredInternetSites: [],
      linkMonitors: 1,
    });

    // a snapshot that lists a cancelled contract as activo again is mirrored as well (only contrato.activado keeps cancelado)
    await db.transaction((tx) =>
      readModel.applyAccountUpdated(
        tx,
        {
          ...account(CANCELLED, company, siteId),
          status: "activo",
          contracts: [snapshot(CANCELLED_CONTRACT, "internet", "activo", ["Sede principal"])],
          reason: "contrato_nuevo",
        },
        meta(),
      ),
    );
    const [revived] = await db
      .select()
      .from(schema.contractRm)
      .where(eq(schema.contractRm.contractId, CANCELLED_CONTRACT));
    expect(revived).toMatchObject({ status: "activo", effectiveEndAt: null });
  });
});

describe("dev force (C8)", () => {
  it("forces a tcp monitor down and up through the same state machine", async () => {
    const res = await http()
      .post("/api/v1/link-monitors")
      .send({
        accountId: ACTIVE,
        siteId: SITE,
        target: "router.test.invalid:443",
        method: "tcp",
        failureThreshold: 2,
      })
      .expect(201);
    const id = res.body.id as string;
    expect(res.body).toMatchObject({
      method: "tcp",
      target: "router.test.invalid:443",
      failureThreshold: 2,
      recoveryThreshold: 2,
    });
    const down = await http().post(`/api/v1/dev/links/${id}/force`).send({ status: "down" }).expect(200);
    expect(down.body.results).toHaveLength(2);
    expect(down.body.results[1]).toMatchObject({ outcome: "fail", status: "down", transition: "down" });
    const caido = await events("monitoreo.enlace.caido.v1", (p) => p["monitorId"] === id);
    expect(caido).toHaveLength(1);
    expect(caido[0]).toMatchObject({ method: "tcp", reopened: false, consecutiveFailures: 2 });
    expect(caido[0]!["carrier"]).toBeUndefined();
    const forced = (await http().get(`/api/v1/link-monitors?accountId=${ACTIVE}`).expect(200)).body.find(
      (m: { id: string }) => m.id === id,
    );
    expect(forced).toMatchObject({ status: "down", lastError: "forzado por el simulador de desarrollo" });
    const up = await http().post(`/api/v1/dev/links/${id}/force`).send({ status: "up" }).expect(200);
    expect(up.body.results).toHaveLength(2);
    expect(up.body.results[1]).toMatchObject({ outcome: "ok", status: "up", transition: "up" });
    const noop = await http().post(`/api/v1/dev/links/${id}/force`).send({ status: "up" }).expect(200);
    expect(noop.body.results).toEqual([]);
    await http().post(`/api/v1/dev/links/${uuidv7()}/force`).send({ status: "down" }).expect(404);
    const incidents = await http().get(`/api/v1/link-incidents?monitorId=${id}`).expect(200);
    expect(incidents.body).toHaveLength(1);
    expect(incidents.body[0].upAt).not.toBeNull();
  });
});

describe("L7 a pause is never continued (reactivation, N36 gate)", () => {
  it("reactivating a monitor deactivated while down closes its incident without events; probing starts afresh", async () => {
    const target = `${DEAD}pausa`;
    const res = await http()
      .post("/api/v1/link-monitors")
      .send({ accountId: ACTIVE, siteId: SITE, target })
      .expect(201);
    const id = res.body.id as string;
    let last: ProbeRunResult | undefined;
    for (let i = 0; i < 3; i++) last = await pass(id);
    expect(last!.results[0]).toMatchObject({ status: "down", transition: "down" });
    const incident = last!.results[0]!.incidentId!;

    // "Desactivar": while inactive the monitor keeps its last known state (the ERP shows it)
    await http().delete(`/api/v1/link-monitors/${id}`).set("content-type", "application/json").expect(200);
    const paused = await monitorRow(id);
    expect(paused).toMatchObject({ active: false, status: "down", consecutiveFailures: 3 });
    expect((await incidentRow(incident)).upAt).toBeNull();

    // "Reactivar" (weeks later): the incident is closed at its last probe without any event, the monitor starts afresh
    const back = await http()
      .patch(`/api/v1/link-monitors/${id}`)
      .set("content-type", "application/json")
      .send({ active: true })
      .expect(200);
    expect(back.body).toMatchObject({
      active: true,
      status: "unknown",
      consecutiveFailures: 0,
      openIncident: null,
    });
    const closed = await incidentRow(incident);
    expect(closed.upAt?.getTime()).toBe(paused.lastProbeAt?.getTime());
    expect(closed.downtimeMin).toBe(downtimeMinutes(closed.downAt, closed.upAt!));

    // one failure after the pause is one failure, counted from now
    const r = await pass(id);
    expect(r.results[0]).toMatchObject({ outcome: "fail", status: "unknown", transition: null });
    const afresh = await monitorRow(id);
    expect(afresh.consecutiveFailures).toBe(1);
    expect(afresh.firstFailureAt?.toISOString()).toBe(r.at);

    // the link answers: up without a transition, and never an enlace.recuperado for the closed incident
    await http()
      .patch(`/api/v1/link-monitors/${id}`)
      .send({ target: `${CUSTOMER_URL}pausa` })
      .expect(200);
    for (let i = 0; i < 2; i++) {
      expect((await pass(id)).results[0]).toMatchObject({ outcome: "ok", status: "up", transition: null });
    }
    expect(await events("monitoreo.enlace.recuperado.v1", (p) => p["incidentId"] === incident)).toHaveLength(
      0,
    );
    expect(await events("monitoreo.enlace.caido.v1", (p) => p["monitorId"] === id)).toHaveLength(1);

    // PATCH active: false deactivates like DELETE: the last known state stays
    const off = await http().patch(`/api/v1/link-monitors/${id}`).send({ active: false }).expect(200);
    expect(off.body).toMatchObject({ active: false, status: "up" });
  });

  it("a monitor whose customer stops being activo is put to rest; when probing resumes it starts afresh", async () => {
    const company = `TEST Enlaces Pausa ${RUN}, S.A.`;
    const siteId = uuidv7();
    const setStatus = (status: "activo" | "suspendido") =>
      db.transaction((tx) =>
        readModel.applyAccountUpdated(
          tx,
          { ...account(PAUSED, company, siteId), status, contracts: [], reason: "estado" },
          meta(),
        ),
      );
    await db.transaction(async (tx) => {
      await readModel.applyAccountCreated(tx, account(PAUSED, company, siteId), meta());
      await readModel.applyContractActivated(tx, internet(PAUSED), meta());
    });
    const res = await http()
      .post("/api/v1/link-monitors")
      .send({ accountId: PAUSED, siteId, target: DEAD })
      .expect(201);
    const id = res.body.id as string;
    const first = await pass(id);
    await pass(id);
    expect(await monitorRow(id)).toMatchObject({ status: "unknown", consecutiveFailures: 2 });

    // suspended with two failures counted: not probed, and those failures are dropped (N36)
    await setStatus("suspendido");
    expect(await pass(id)).toMatchObject({ probed: 0, results: [] });
    expect(await monitorRow(id)).toMatchObject({
      active: true,
      status: "unknown",
      consecutiveFailures: 0,
      firstFailureAt: null,
    });

    // activo again: one failure is not a down, and the outage starts at the first failure after the pause
    await setStatus("activo");
    const r1 = await pass(id);
    expect(r1).toMatchObject({ probed: 1 });
    expect(r1.results[0]).toMatchObject({ outcome: "fail", status: "unknown", transition: null });
    await pass(id);
    const r3 = await pass(id);
    expect(r3.results[0]).toMatchObject({ status: "down", transition: "down" });
    const incident = r3.results[0]!.incidentId!;
    const down = await events("monitoreo.enlace.caido.v1", (p) => p["monitorId"] === id);
    expect(down).toHaveLength(1);
    expect(down[0]).toMatchObject({ incidentId: incident, downAt: r1.at, reopened: false });
    expect(down[0]!["downAt"]).not.toBe(first.at);

    // suspended while down: the open incident is closed at its last probe, without any event
    await setStatus("suspendido");
    expect((await pass(id)).probed).toBe(0);
    expect((await incidentRow(incident)).upAt?.toISOString()).toBe(r3.at);
    expect(await monitorRow(id)).toMatchObject({ status: "unknown", consecutiveFailures: 0 });

    // activo again with the link up: up without a transition, never an enlace.recuperado for that incident
    await setStatus("activo");
    await http()
      .patch(`/api/v1/link-monitors/${id}`)
      .send({ target: `${CUSTOMER_URL}suspendida` })
      .expect(200);
    for (let i = 0; i < 2; i++) {
      expect((await pass(id)).results[0]).toMatchObject({ outcome: "ok", status: "up", transition: null });
    }
    expect(await events("monitoreo.enlace.recuperado.v1", (p) => p["incidentId"] === incident)).toHaveLength(
      0,
    );
  });
});

describe("A1 carrier claim number, account reference and the > 6 h credit request (D30)", () => {
  const H7 = 7 * 60 * 60_000;
  let creditMonitor = "";
  let creditIncident = "";
  let creditTicket = "";
  let creditAt = "";

  it("A1-L6 PATCH /link-incidents/:id records and clears the carrier claim number; unknown → 404 incident_unknown", async () => {
    const status = await http().get("/api/v1/status").expect(200);
    expect(status.body.creditClaimThresholdMin).toBe(360);

    const res = await http()
      .post("/api/v1/link-monitors")
      .send({
        accountId: ACTIVE,
        siteId: SITE,
        target: "a1-credito.test.invalid:443",
        method: "tcp",
        carrierName: "TEST Operador",
        carrierEmail: "noc@operador.test",
        circuitId: `CIR-A1-${RUN}`,
        carrierAccountRef: "CTA-TEST-1",
      })
      .expect(201);
    creditMonitor = res.body.id as string;
    expect(res.body).toMatchObject({ carrierAccountRef: "CTA-TEST-1" });
    await http()
      .post("/api/v1/link-monitors")
      .send({
        accountId: ACTIVE,
        siteId: SITE,
        target: "a1-vacio.test.invalid:443",
        method: "tcp",
        carrierAccountRef: "",
      })
      .expect(400);

    // the outage started 7 hours ago (dev backdate, A1)
    const downAt = new Date(Date.now() - H7);
    await http()
      .post(`/api/v1/dev/links/${creditMonitor}/force`)
      .send({ status: "down", at: "ayer" })
      .expect(400);
    const down = await http()
      .post(`/api/v1/dev/links/${creditMonitor}/force`)
      .send({ status: "down", at: downAt.toISOString() })
      .expect(200);
    expect(down.body.at).toBe(downAt.toISOString());
    const last = down.body.results.at(-1) as { transition: string; incidentId: string; ticketRef: string };
    expect(last.transition).toBe("down");
    creditIncident = last.incidentId;
    creditTicket = last.ticketRef;
    expect((await incidentRow(creditIncident)).downAt.toISOString()).toBe(downAt.toISOString());

    const set = await http()
      .patch(`/api/v1/link-incidents/${creditIncident}`)
      .send({ carrierClaimNumber: " R-TEST-1 " })
      .expect(200);
    expect(set.body).toMatchObject({
      id: creditIncident,
      ticketRef: creditTicket,
      upAt: null,
      carrierClaimNumber: "R-TEST-1",
      creditClaimRequestedAt: null,
    });
    expect(Date.parse(set.body.carrierClaimNumberAt as string)).toBeGreaterThanOrEqual(testStart.getTime());

    const cleared = await http()
      .patch(`/api/v1/link-incidents/${creditIncident}`)
      .send({ carrierClaimNumber: null })
      .expect(200);
    expect(cleared.body).toMatchObject({ carrierClaimNumber: null, carrierClaimNumberAt: null });
    expect(await incidentRow(creditIncident)).toMatchObject({
      carrierClaimNumber: null,
      carrierClaimNumberAt: null,
    });

    await http()
      .patch(`/api/v1/link-incidents/${creditIncident}`)
      .send({ carrierClaimNumber: "" })
      .expect(400);
    await http().patch(`/api/v1/link-incidents/${creditIncident}`).send({}).expect(400);
    await http()
      .patch(`/api/v1/link-incidents/${creditIncident}`)
      .send({ carrierClaimNumber: "R-1", downtimeMin: 0 })
      .expect(400);
    const unknown = await http()
      .patch(`/api/v1/link-incidents/${uuidv7()}`)
      .send({ carrierClaimNumber: "R-TEST-X" })
      .expect(404);
    expect(unknown.body.errors[0]).toMatchObject({
      code: "incident_unknown",
      message: "No encontramos esa caída del enlace",
    });

    await http()
      .patch(`/api/v1/link-incidents/${creditIncident}`)
      .send({ carrierClaimNumber: "R-TEST-1" })
      .expect(200);
    const listed = await http().get(`/api/v1/link-incidents?id=${creditIncident}`).expect(200);
    expect(listed.body[0]).toMatchObject({ carrierClaimNumber: "R-TEST-1", creditClaimRequestedAt: null });
  });

  it("A1-L7 the account reference travels in enlace.caido; a 7-hour outage flags one credit request at recovery", async () => {
    const caido = await events("monitoreo.enlace.caido.v1", (p) => p["monitorId"] === creditMonitor);
    expect(caido).toHaveLength(1);
    expect(caido[0]).toMatchObject({
      incidentId: creditIncident,
      reopened: false,
      company: COMPANY,
      carrier: {
        name: "TEST Operador",
        email: "noc@operador.test",
        circuitId: `CIR-A1-${RUN}`,
        accountRef: "CTA-TEST-1",
      },
    });

    const up = await http()
      .post(`/api/v1/dev/links/${creditMonitor}/force`)
      .send({ status: "up" })
      .expect(200);
    expect(up.body.results.at(-1)).toMatchObject({ transition: "up", incidentId: creditIncident });
    creditAt = up.body.at as string;
    const incident = await incidentRow(creditIncident);
    expect(incident.downtimeMin).toBeGreaterThanOrEqual(420);
    expect(incident.creditClaimRequestedAt?.toISOString()).toBe(creditAt);

    const recovered = await events(
      "monitoreo.enlace.recuperado.v1",
      (p) => p["incidentId"] === creditIncident,
    );
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({
      ticketId: creditTicket,
      monitorId: creditMonitor,
      accountId: ACTIVE,
      siteName: "Sede principal",
      siteAddress: "Calle 50, San Francisco",
      company: COMPANY,
      downtimeMin: incident.downtimeMin,
      carrier: { name: "TEST Operador", email: "noc@operador.test", accountRef: "CTA-TEST-1" },
      carrierClaimNumber: "R-TEST-1",
      creditClaim: { thresholdMin: 360 },
    });

    const view = await http().get(`/api/v1/link-incidents?id=${creditIncident}`).expect(200);
    expect(view.body[0]).toMatchObject({ creditClaimRequestedAt: creditAt, carrierClaimNumber: "R-TEST-1" });
  });

  it("A1-L9 a flap after the credit request and a second recovery → no second creditClaim", async () => {
    const down = await http()
      .post(`/api/v1/dev/links/${creditMonitor}/force`)
      .send({ status: "down" })
      .expect(200);
    expect(down.body.results.at(-1)).toMatchObject({ transition: "down", incidentId: creditIncident });
    const reopened = await events("monitoreo.enlace.caido.v1", (p) => p["monitorId"] === creditMonitor);
    expect(reopened).toHaveLength(2);
    expect(reopened[1]).toMatchObject({ incidentId: creditIncident, reopened: true });
    expect(await incidentRow(creditIncident)).toMatchObject({ upAt: null, reopenedCount: 1 });

    await http().post(`/api/v1/dev/links/${creditMonitor}/force`).send({ status: "up" }).expect(200);
    const incident = await incidentRow(creditIncident);
    // counted from the original down_at: still over the threshold, but the request was already made
    expect(incident.downtimeMin).toBeGreaterThanOrEqual(420);
    expect(incident.creditClaimRequestedAt?.toISOString()).toBe(creditAt);
    const recovered = await events(
      "monitoreo.enlace.recuperado.v1",
      (p) => p["incidentId"] === creditIncident,
    );
    expect(recovered).toHaveLength(2);
    expect(recovered[1]).toMatchObject({
      carrierClaimNumber: "R-TEST-1",
      carrier: { accountRef: "CTA-TEST-1" },
    });
    expect(recovered[1]!["creditClaim"]).toBeUndefined();

    // the account reference can be changed and cleared like the other carrier fields
    const patched = await http()
      .patch(`/api/v1/link-monitors/${creditMonitor}`)
      .send({ carrierAccountRef: null })
      .expect(200);
    expect(patched.body.carrierAccountRef).toBeNull();
    await http().patch(`/api/v1/link-monitors/${creditMonitor}`).send({ carrierAccountRef: "" }).expect(400);
  });

  it("A1-L8 a 30-minute outage → no creditClaim and no credit flag", async () => {
    const res = await http()
      .post("/api/v1/link-monitors")
      .send({ accountId: ACTIVE, siteId: SITE, target: "a1-corto.test.invalid:443", method: "tcp" })
      .expect(201);
    const id = res.body.id as string;
    expect(res.body.carrierAccountRef).toBeNull();
    const down = await http()
      .post(`/api/v1/dev/links/${id}/force`)
      .send({ status: "down", at: new Date(Date.now() - 30 * 60_000).toISOString() })
      .expect(200);
    const incidentId = (down.body.results.at(-1) as { incidentId: string }).incidentId;
    await http().post(`/api/v1/dev/links/${id}/force`).send({ status: "up" }).expect(200);
    const incident = await incidentRow(incidentId);
    expect(incident.downtimeMin).toBeGreaterThanOrEqual(30);
    expect(incident.downtimeMin).toBeLessThanOrEqual(31);
    expect(incident.creditClaimRequestedAt).toBeNull();
    const recovered = await events("monitoreo.enlace.recuperado.v1", (p) => p["incidentId"] === incidentId);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({ company: COMPANY, siteAddress: "Calle 50, San Francisco" });
    expect(recovered[0]!["creditClaim"]).toBeUndefined();
    expect(recovered[0]!["carrierClaimNumber"]).toBeUndefined();
    expect(recovered[0]!["carrier"]).toBeUndefined();
  });
});
