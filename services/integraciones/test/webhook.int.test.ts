import type { INestApplication } from "@nestjs/common";
import { ENV, EventBus } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ControlsService } from "../src/application/controls.service.js";
import { CustomerSyncService } from "../src/application/customer-sync.service.js";
import { WebhookService } from "../src/application/webhook.service.js";
import { INTEGRACIONES_SUBJECTS } from "../src/events/clientes.consumer.js";
import * as schema from "../src/infrastructure/db/index.js";
import type { IntegracionesEnv } from "../src/infrastructure/env.js";
import type { NetopsClient } from "../src/infrastructure/netops.client.js";

import {
  COMPANY_PREFIX,
  type Db,
  RUN,
  accountCreated,
  cleanup,
  contractActivated,
  events,
  meta,
  postWebhook,
  silenceOutbox,
  startApp,
  subjectsFor,
} from "./support.js";

/** CONTRACT §16 row "integraciones API": webhook paths, idempotency, sweep, simulator gate, controls, access log. */
const ACCOUNT = uuidv7();
const SUSPENDED = uuidv7();
const LATE = uuidv7();
const SITE = uuidv7();
const FOREIGN_SITE = uuidv7();
const COMPANY = `${COMPANY_PREFIX} Webhook ${RUN}, S.A.`;
const PERIOD = new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 7);

let app: INestApplication;
let db: Db;
let sync: CustomerSyncService;
let webhooks: WebhookService;
let savedControls: (typeof schema.netopsStatus.$inferSelect) | undefined;
let n = 0;
const did = (label: string) => `test-${RUN}-${label}-${++n}`;
const http = () => request(app.getHttpServer());

const ticketData = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  customerExternalId: ACCOUNT,
  siteExternalId: SITE,
  kind: "device_alert",
  severity: "critical",
  title: "Servidor sin respuesta",
  startedAt: new Date().toISOString(),
  links: [{ label: "Ver en NetOps", url: "https://netops.example.test/i/1" }],
  ...over,
});

beforeAll(async () => {
  ({ app, db } = await startApp());
  sync = app.get(CustomerSyncService);
  webhooks = app.get(WebhookService);
  [savedControls] = await db.select().from(schema.netopsStatus).where(eq(schema.netopsStatus.id, "netops"));
  await cleanup(db, [ACCOUNT, SUSPENDED, LATE]);
  await db.transaction(async (tx) => {
    await sync.applyAccountCreated(tx, accountCreated(ACCOUNT, COMPANY, [{ siteId: SITE, name: "Sede principal" }]), meta());
    await sync.applyContract(tx, ACCOUNT, sync.activated(contractActivated(ACCOUNT, "soporte")), meta());
    await sync.applyAccountCreated(tx, accountCreated(SUSPENDED, `${COMPANY_PREFIX} Suspendida ${RUN}, S.A.`, []), meta());
  });
  await db.update(schema.accountRm).set({ status: "suspendido" }).where(eq(schema.accountRm.accountId, SUSPENDED));
});

afterAll(async () => {
  await silenceOutbox(db);
  await cleanup(db, [ACCOUNT, SUSPENDED, LATE]);
  await db.delete(schema.netopsStatus).where(eq(schema.netopsStatus.id, "netops"));
  if (savedControls) await db.insert(schema.netopsStatus).values(savedControls);
  await app.close();
});

describe("consumer registrations", () => {
  it("registers exactly the six clientes subjects of §2.6", () => {
    expect([...app.get(EventBus).subjects].sort()).toEqual([...INTEGRACIONES_SUBJECTS].sort());
    expect(INTEGRACIONES_SUBJECTS).toHaveLength(6);
  });
});

describe("signature and validation (§3.1)", () => {
  it("a bad signature → 401 and nothing stored", async () => {
    const id = did("badsig");
    const res = await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`), { deliveryId: id, secret: "another-secret-entirely-0123456789ab" });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "firma_invalida", reason: "no_coincide" });
    expect(await webhooks.byDeliveryId(id)).toBeUndefined();
  });

  it("a stale t → 401 vencida; a missing header → 401 falta", async () => {
    const id = did("stale");
    const res = await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`), { deliveryId: id, t: Math.floor(Date.now() / 1000) - 400 });
    expect(res.status).toBe(401);
    expect(res.body.reason).toBe("vencida");
    const none = await http().post("/api/v1/webhooks/netops").set("content-type", "application/json").set("x-netops-delivery", did("nosig")).send("{}");
    expect(none.status).toBe(401);
    expect(none.body.reason).toBe("falta");
  });

  it("invalid payload → 422 rechazado; the same delivery again → 422 duplicado (stored outcome replayed)", async () => {
    const id = did("invalid");
    const res = await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`, { severity: "urgent" }), { deliveryId: id });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("payload_invalido");
    expect((res.body.issues as string[]).join(" ")).toContain("severity");
    expect((await webhooks.byDeliveryId(id))?.status).toBe("rechazado");
    const again = await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`, { severity: "urgent" }), { deliveryId: id });
    expect(again.status).toBe(422);
    expect(again.body).toMatchObject({ error: "payload_invalido", duplicado: true });
  });

  it("unknown type → 200 ignorado (stored); header ≠ body type → 422", async () => {
    const id = did("unknown");
    const res = await postWebhook(app, "ticket.created", { x: 1 }, { deliveryId: id });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ignorado");
    expect((await webhooks.byDeliveryId(id))?.status).toBe("ignorado");
    const mismatch = await postWebhook(app, "ticket.requested", ticketData("x"), { deliveryId: did("mismatch"), headerType: "ticket.updated" });
    expect(mismatch.status).toBe(422);
  });

  it("a body above the JSON limit → 413, nothing stored", async () => {
    const id = did("big");
    const raw = JSON.stringify({ type: "ticket.requested", version: 1, occurredAt: new Date().toISOString(), data: { pad: "x".repeat(1_200_000) } });
    const res = await postWebhook(app, "ticket.requested", null, { deliveryId: id, raw });
    expect(res.status).toBe(413);
    expect(await webhooks.byDeliveryId(id)).toBeUndefined();
  });
});

describe("tickets (§3.2, D5)", () => {
  it("ticket.requested → netops_tickets + integraciones.ticket.solicitado; same delivery → 200 duplicado", async () => {
    const id = did("ticket");
    const res = await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`), { deliveryId: id });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "procesado", outcome: "ticket_creado" });
    const [t] = await db.select().from(schema.netopsTickets).where(eq(schema.netopsTickets.externalId, `nt-${id}`));
    expect(t).toMatchObject({ accountId: ACCOUNT, siteId: SITE, kind: "device_alert", status: "abierto" });
    const ev = await events(db, "integraciones.ticket.solicitado.v1", (p) => p["externalId"] === `nt-${id}`);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ ticketId: t?.ticketId, source: "netops", accountId: ACCOUNT, siteId: SITE, siteName: "Sede principal", kind: "device_alert", severity: "critical", simulated: false });
    const dup = await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`), { deliveryId: id });
    expect(dup.body).toEqual({ status: "duplicado", stored: "procesado", deliveryId: id });
  });

  it("the same NetOps id in a new delivery creates nothing new", async () => {
    const id = did("ticket2");
    await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`), { deliveryId: id }).expect(200);
    const res = await postWebhook(app, "ticket.requested", ticketData(`nt-${id}`), { deliveryId: did("ticket2b") });
    expect(res.body).toMatchObject({ status: "procesado", outcome: "ticket_repetido" });
    expect(await events(db, "integraciones.ticket.solicitado.v1", (p) => p["externalId"] === `nt-${id}`)).toHaveLength(1);
  });

  it("two identical concurrent requests → one stored row, one procesado, one duplicado, no 500", async () => {
    const id = did("race");
    const data = ticketData(`nt-${id}`);
    const raw = JSON.stringify({ type: "ticket.requested", version: 1, occurredAt: new Date().toISOString(), data });
    const [a, b] = await Promise.all([
      postWebhook(app, "ticket.requested", null, { deliveryId: id, raw }),
      postWebhook(app, "ticket.requested", null, { deliveryId: id, raw }),
    ]);
    expect([a?.status, b?.status]).toEqual([200, 200]);
    expect([a?.body.status, b?.body.status].sort()).toEqual(["duplicado", "procesado"]);
    const rows = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.deliveryId, id));
    expect(rows).toHaveLength(1);
    expect(await events(db, "integraciones.ticket.solicitado.v1", (p) => p["externalId"] === `nt-${id}`)).toHaveLength(1);
  });

  it("suspended account → descartado cuenta_no_activa; foreign site → descartado sede_ajena", async () => {
    const s = await postWebhook(app, "ticket.requested", ticketData(`nt-${did("x")}`, { customerExternalId: SUSPENDED, siteExternalId: undefined }), { deliveryId: did("susp") });
    expect(s.body).toMatchObject({ status: "descartado", reason: "cuenta_no_activa" });
    const f = await postWebhook(app, "ticket.requested", ticketData(`nt-${did("y")}`, { siteExternalId: FOREIGN_SITE }), { deliveryId: did("foreign") });
    expect(f.body).toMatchObject({ status: "descartado", reason: "sede_ajena" });
  });

  it("out of order: ticket.updated before ticket.requested → pendiente → after the request, the sweep → procesado", async () => {
    const ext = `nt-${did("ooo")}`;
    const upd = did("ooo-upd");
    const res = await postWebhook(app, "ticket.updated", { id: ext, at: new Date().toISOString(), note: "Técnico en camino" }, { deliveryId: upd });
    expect(res.body.status).toBe("pendiente");
    await postWebhook(app, "ticket.requested", ticketData(ext), { deliveryId: did("ooo-req") }).expect(200);
    const r = await webhooks.deliveriesPass(new Date(Date.now() + 2 * 60_000));
    expect(r.procesado).toBeGreaterThanOrEqual(1);
    expect((await webhooks.byDeliveryId(upd))?.status).toBe("procesado");
    const notes = await events(db, "integraciones.ticket.actualizado.v1", (p) => p["externalId"] === ext);
    expect(notes).toMatchObject([{ action: "nota", note: "Técnico en camino" }]);
  });

  it("incident.resolved → resuelto once with the resolution; again → a note; a link ticket gets the outage duration", async () => {
    const ext = `nt-${did("link")}`;
    await postWebhook(app, "ticket.requested", ticketData(ext, { kind: "LINK_DOWN" }), { deliveryId: did("link-req") }).expect(200);
    const res = await postWebhook(app, "incident.resolved", { id: ext, resolvedAt: new Date().toISOString(), durationMin: 42, cause: "Corte de fibra" }, { deliveryId: did("link-res") });
    expect(res.body).toMatchObject({ status: "procesado", outcome: "ticket_resuelto" });
    await postWebhook(app, "incident.resolved", { id: ext, resolvedAt: new Date().toISOString(), durationMin: 43 }, { deliveryId: did("link-res2") }).expect(200);
    const ev = await events(db, "integraciones.ticket.actualizado.v1", (p) => p["externalId"] === ext);
    expect(ev).toMatchObject([
      { action: "resuelto", note: "Resuelto en Vijor NetOps tras 42 min sin servicio. Causa: Corte de fibra", resolution: { durationMin: 42, cause: "Corte de fibra" } },
      { action: "nota", note: "NetOps volvió a reportar la resolución." },
    ]);
    const [t] = await db.select().from(schema.netopsTickets).where(eq(schema.netopsTickets.externalId, ext));
    expect(t?.status).toBe("resuelto");
    expect(t?.kind).toBe("link_down");
  });

  it("carrier.claim.updated with creditRequested → only ticket.actualizado (reclamo_operador), nothing for billing (m12)", async () => {
    const ext = `nt-${did("claim")}`;
    await postWebhook(app, "ticket.requested", ticketData(ext, { kind: "link_down" }), { deliveryId: did("claim-req") }).expect(200);
    const [t] = await db.select().from(schema.netopsTickets).where(eq(schema.netopsTickets.externalId, ext));
    const claim = { customerExternalId: ACCOUNT, siteExternalId: SITE, claimNumber: `R-${RUN}`, creditRequested: true, ticketId: ext };
    const res = await postWebhook(app, "carrier.claim.updated", claim, { deliveryId: did("claim") });
    expect(res.body).toMatchObject({ status: "procesado", outcome: "reclamo_anotado" });
    const again = await postWebhook(app, "carrier.claim.updated", claim, { deliveryId: did("claim2") });
    expect(again.body.outcome).toBe("reclamo_repetido");
    const subjects = await subjectsFor(db, (p) => p["ticketId"] === t?.ticketId);
    expect(subjects.sort()).toEqual(["integraciones.ticket.actualizado.v1", "integraciones.ticket.solicitado.v1"]);
    const notes = await events(db, "integraciones.ticket.actualizado.v1", (p) => p["externalId"] === ext);
    expect(notes).toMatchObject([
      {
        action: "reclamo_operador",
        note: `Reclamo al operador registrado en Vijor NetOps: número R-${RUN}. Se pidió al operador el crédito por el tiempo sin servicio.`,
        claim: { claimNumber: `R-${RUN}`, creditRequested: true, siteId: SITE },
      },
    ]);
  });
});

describe("usage, access, report (§3.2)", () => {
  it("usage.monthly → uso.mensual once; same values → nothing; corrected → revision 2", async () => {
    const data = { customerExternalId: ACCOUNT, period: PERIOD, devicesCounted: 12, usersCounted: 30, servers: 2 };
    expect((await postWebhook(app, "usage.monthly", data, { deliveryId: did("usage") })).body.outcome).toBe("uso_registrado");
    expect((await postWebhook(app, "usage.monthly", data, { deliveryId: did("usage") })).body.outcome).toBe("uso_sin_cambio");
    expect((await postWebhook(app, "usage.monthly", { ...data, devicesCounted: 13 }, { deliveryId: did("usage") })).body.outcome).toBe("uso_corregido");
    const ev = await events(db, "integraciones.uso.mensual.v1", (p) => p["accountId"] === ACCOUNT);
    expect(ev).toMatchObject([
      { period: PERIOD, devicesCounted: 12, usersCounted: 30, servers: 2, revision: 1 },
      { period: PERIOD, devicesCounted: 13, revision: 2 },
    ]);
  });

  it("access.recorded without id → accessId netops-delivery:<id>; redelivery → one row and one event", async () => {
    const id = did("access");
    const data = { customerExternalId: ACCOUNT, at: new Date().toISOString(), technician: "tec-7", technicianName: "Luis Tec", device: "PC-CAJA", action: "remote_session" };
    await postWebhook(app, "access.recorded", data, { deliveryId: id }).expect(200);
    await postWebhook(app, "access.recorded", data, { deliveryId: id }).expect(200);
    const rows = await db.select().from(schema.accessRecords).where(eq(schema.accessRecords.accessId, `netops-delivery:${id}`));
    expect(rows).toHaveLength(1);
    const ev = await events(db, "integraciones.acceso.registrado.v1", (p) => p["accessId"] === `netops-delivery:${id}`);
    expect(ev).toMatchObject([{ accountId: ACCOUNT, technicianId: "tec-7", device: "PC-CAJA", action: "sesion_remota", actionRaw: "remote_session" }]);
    const withId = await postWebhook(app, "access.recorded", { ...data, id: `a-${RUN}` }, { deliveryId: did("access-id") });
    expect(withId.body.outcome).toBe("acceso_registrado");
    expect(await events(db, "integraciones.acceso.registrado.v1", (p) => p["accessId"] === `netops:a-${RUN}`)).toHaveLength(1);
  });

  it("an account integraciones does not know yet → pendiente → after cuenta.creada the sweep applies it", async () => {
    const id = did("late");
    const res = await postWebhook(app, "access.recorded", { customerExternalId: LATE, at: new Date().toISOString(), technician: "t", device: "PC", action: "script" }, { deliveryId: id });
    expect(res.body.status).toBe("pendiente");
    await db.transaction((tx) => sync.applyAccountCreated(tx, accountCreated(LATE, `${COMPANY_PREFIX} Tarde ${RUN}, S.A.`, []), meta()));
    await webhooks.deliveriesPass(new Date(Date.now() + 2 * 60_000));
    expect((await webhooks.byDeliveryId(id))?.status).toBe("procesado");
  });

  it("a pending delivery past the retry window → descartado", async () => {
    const id = did("expire");
    await postWebhook(app, "ticket.updated", { id: `nt-never-${RUN}`, at: new Date().toISOString(), note: "x" }, { deliveryId: id }).expect(200);
    await webhooks.deliveriesPass(new Date(Date.now() + 25 * 3_600_000));
    const row = await webhooks.byDeliveryId(id);
    expect(row?.status).toBe("descartado");
    expect(row?.outcome).toContain("vencido");
  });

  it("report.published → informe_tecnico.publicado when the URL changes only", async () => {
    const data = { customerExternalId: ACCOUNT, period: PERIOD, url: `https://netops.example.test/r/${RUN}`, publishedAt: new Date().toISOString() };
    expect((await postWebhook(app, "report.published", data, { deliveryId: did("rep") })).body.outcome).toBe("informe_publicado");
    expect((await postWebhook(app, "report.published", data, { deliveryId: did("rep") })).body.outcome).toBe("informe_sin_cambio");
    expect(await events(db, "integraciones.informe_tecnico.publicado.v1", (p) => p["accountId"] === ACCOUNT)).toHaveLength(1);
  });
});

describe("controls (§3.4, §6.6)", () => {
  it("monitoring.status via webhook → GET /controls (source webhook, labels, unmonitored sites)", async () => {
    const res = await postWebhook(
      app,
      "monitoring.status",
      { sources: [{ kind: "rmm", mode: "real" }], unmonitoredSites: [SITE], controls: [{ key: "backup.cloud", active: true, real: true }] },
      { deliveryId: did("ctl") },
    );
    expect(res.body.status).toBe("procesado");
    const v = await http().get("/api/v1/controls").expect(200);
    expect(v.body).toMatchObject({
      mode: "simulated",
      envName: "test",
      source: "webhook",
      stale: false,
      controls: [{ key: "backup.cloud", label: "Respaldos en la nube vigilados", active: true, real: true }],
      unmonitoredInternetSites: 1,
    });
  });

  it("the dev simulator stores source simulador with real false", async () => {
    await http()
      .post("/api/v1/dev/netops/controls")
      .send({ controls: [{ key: "endpoint.antivirus", active: true, real: true }], deliveryId: did("simctl") })
      .expect(200);
    const v = await http().get("/api/v1/controls").expect(200);
    expect(v.body).toMatchObject({ source: "simulador", controls: [{ key: "endpoint.antivirus", active: true, real: false }] });
  });

  it("the real-mode poll stores source poll; a failing poll changes nothing", async () => {
    const ok: NetopsClient = {
      mode: "real",
      putCustomer: () => Promise.resolve({ ok: true, status: 200 }),
      getControls: () => Promise.resolve({ ok: true, report: { sources: [], unmonitoredSites: [], controls: [{ key: "usage.monthly_count", active: true, real: true }] } }),
    };
    const failing: NetopsClient = { ...ok, getControls: () => Promise.resolve({ ok: false, error: "HTTP 503" }) };
    const env = app.get<IntegracionesEnv>(ENV);
    const log = { warn: () => undefined } as never;
    expect(await new ControlsService(db, env, log, ok).pollPass()).toEqual({ polled: true });
    expect((await app.get(ControlsService).view()).source).toBe("poll");
    expect(await new ControlsService(db, env, log, failing).pollPass()).toEqual({ polled: false, error: "HTTP 503" });
    expect((await app.get(ControlsService).view()).controls[0]?.key).toBe("usage.monthly_count");
  });
});

describe("dev simulator gate (D15) and status", () => {
  it("/dev/netops/* answers 403 dev_only with ENV_NAME=staging and with NETOPS_MODE=real", async () => {
    const env = app.get<IntegracionesEnv>(ENV);
    const body = { accountId: ACCOUNT, period: PERIOD, devicesCounted: 1 };
    env.ENV_NAME = "staging";
    try {
      const r = await http().post("/api/v1/dev/netops/usage").send(body);
      expect(r.status).toBe(403);
      expect(JSON.stringify(r.body)).toContain("dev_only");
    } finally {
      env.ENV_NAME = "test";
    }
    env.NETOPS_MODE = "real";
    try {
      expect((await http().get("/api/v1/dev/netops/customers")).status).toBe(403);
    } finally {
      env.NETOPS_MODE = "simulated";
    }
  });

  it("dev tickets go through the same ingest: ticket + externalId + ticketId; bad-signature → 401", async () => {
    const r = await http()
      .post("/api/v1/dev/netops/tickets")
      .send({ accountId: ACCOUNT, kind: "backup_failed", severity: "warning", title: "Respaldo falló", deliveryId: did("simt") })
      .expect(200);
    expect(r.body).toMatchObject({ status: "procesado", outcome: "ticket_creado" });
    expect(r.body.externalId).toMatch(/^sim-/);
    expect(r.body.ticketId).toMatch(/^[0-9a-f-]{36}$/);
    const bad = await http().post("/api/v1/dev/netops/bad-signature").send({ type: "ticket.requested", data: {} });
    expect(bad.status).toBe(401);
    expect(bad.body).toMatchObject({ error: "firma_invalida", reason: "no_coincide" });
    const stale = await http().post("/api/v1/dev/netops/webhook").send({ type: "ticket.requested", data: {}, ageSec: 400, deliveryId: did("simstale") });
    expect(stale.status).toBe(401);
  });

  it("GET /status: simulated, dev tools, no secret", async () => {
    const r = await http().get("/api/v1/status").expect(200);
    expect(r.body).toMatchObject({ envName: "test", mode: "simulated", apiConfigured: false, webhookSecretStrong: true, devTools: true });
    expect(JSON.stringify(r.body)).not.toContain("test-netops-webhook-secret");
  });

  it("GET /accounts/:id/netops records integraciones.consulta.registrada (@CustomerData)", async () => {
    const r = await http().get(`/api/v1/accounts/${ACCOUNT}/netops`).expect(200);
    expect(r.body.lastUsage).toMatchObject({ period: PERIOD, devicesCounted: 13 });
    expect(r.body.technicalReports).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await events(db, "integraciones.consulta.registrada.v1", (p) => p["accountId"] === ACCOUNT && p["resource"] === "monitoreo")).not.toHaveLength(0);
  });

  it("GET /deliveries lists without payload; POST /deliveries/:id/retry re-applies a rechazado row", async () => {
    const list = await http().get("/api/v1/deliveries?status=rechazado&limit=5").expect(200);
    expect(list.body.length).toBeGreaterThan(0);
    expect(list.body[0]).not.toHaveProperty("payload");
    const id = did("retry");
    await postWebhook(app, "ticket.updated", { id: `nt-none-${RUN}`, at: new Date().toISOString() }, { deliveryId: id }).expect(422);
    const row = await webhooks.byDeliveryId(id);
    const r = await http().post(`/api/v1/deliveries/${row?.id}/retry`).expect(200);
    expect(r.body).toEqual({ status: "rechazado" });
    const done = await db.select().from(schema.webhookDeliveries).where(and(eq(schema.webhookDeliveries.deliveryId, id)));
    expect(done[0]?.attempts).toBe(2);
    const procesado = await http().get("/api/v1/deliveries?status=procesado&limit=1").expect(200);
    await http().post(`/api/v1/deliveries/${(procesado.body as { id: string }[])[0]?.id}/retry`).expect(409);
  });
});
