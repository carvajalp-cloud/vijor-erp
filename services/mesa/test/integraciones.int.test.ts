import type { INestApplication } from "@nestjs/common";
import type { IntegracionTicketActualizado, IntegracionTicketSolicitado, PayloadOf } from "@vijor/events";
import { and, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, meta, outboxPayloads, seedAccount } from "./support.js";

/**
 * Phase 8 (CONTRACT §16 row mesa, D5, m3): tickets requested by Vijor NetOps through `integraciones.ticket.solicitado`
 * open with the id pre-allocated by integraciones, are idempotent by that id and by `netops:<externalId>`, never
 * notify the customer, and `integraciones.ticket.actualizado` adds a note or resolves them. Replaces the Phase-3
 * `monitoring.int.test.ts`.
 */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };

type Request = PayloadOf<typeof IntegracionTicketSolicitado>;
type Update = PayloadOf<typeof IntegracionTicketActualizado>;

async function ticket(id: string) {
  return db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) });
}
async function eventsOf(id: string) {
  return db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, id));
}
function request(extra: Partial<Request> = {}): Request {
  const now = new Date().toISOString();
  return {
    ticketId: uuidv7(),
    externalId: `TEST-NO-${uuidv7()}`,
    source: "netops",
    accountId: acc.accountId,
    kind: "device_alert",
    kindRaw: "agent_offline",
    severity: "critical",
    title: "TEST-SRV-ARCHIVOS dejó de reportar",
    detail: "TEST el agente no reporta desde hace 15 minutos",
    startedAt: now,
    receivedAt: now,
    links: [{ label: "Ver en NetOps", url: "https://netops.example.test/i/1" }],
    simulated: true,
    ...extra,
  };
}
function update(r: Request, extra: Partial<Update> = {}): Update {
  return { ticketId: r.ticketId, externalId: r.externalId, action: "nota", at: new Date().toISOString(), note: "TEST NetOps sigue revisando", simulated: true, ...extra };
}
const create = (r: Request) => db.transaction((tx) => tickets.fromNetopsRequest(tx, r, meta()));
const apply = (u: Update) => db.transaction((tx) => tickets.fromNetopsUpdate(tx, u, meta()));

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  tickets = app.get(TicketsService);
  acc = await seedAccount(app, db);
});

afterAll(async () => {
  await cleanup(db, [acc.accountId], testStart);
  await app.close();
});

describe("NetOps tickets (Phase 8)", () => {
  it("N1 a request opens a monitor/alerta_rmm ticket with the pre-allocated id; a redelivery is a no-op; no customer notice", async () => {
    const r = request();
    expect(await create(r)).toEqual({ action: "created", ticketId: r.ticketId });
    expect(await create(r)).toEqual({ action: "exists", ticketId: r.ticketId });
    const t = await ticket(r.ticketId);
    expect(t).toMatchObject({
      channel: "monitor",
      kind: "alerta_rmm",
      priority: "alta",
      subject: `Aviso técnico: ${r.title}`,
      description: r.detail,
      externalRef: `netops:${r.externalId}`,
      notifyCustomer: false,
      contractId: acc.contractId,
      createdBy: "integraciones",
    });
    expect(t?.classification).toMatchObject({ rule: "netops:device_alert", auto: true });
    expect(t?.slaState.simulated).toBe(true);
    const sistema = (await eventsOf(r.ticketId)).filter((e) => e.kind === "sistema");
    expect(sistema).toHaveLength(1);
    expect(sistema[0]?.body).toBe(`Vijor NetOps pidió atención (nivel crítico): ${r.title} (simulado)`);
    // The ERP's "Origen: Vijor NetOps" panel (apps/erp/src/lib/netops.ts) reads exactly these keys (CONTRACT §4.3 / §9.1).
    expect(sistema[0]?.data).toMatchObject({
      source: "netops",
      externalId: r.externalId,
      kind: "device_alert",
      kindRaw: "agent_offline",
      severity: "critical",
      startedAt: r.startedAt,
      links: r.links,
    });
    expect(sistema[0]?.data).not.toHaveProperty("siteName");
    const created = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === r.ticketId);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ channel: "monitor", kind: "alerta_rmm", notifyCustomer: false, externalRef: `netops:${r.externalId}` });
    // notificaciones sends ticket_abierto only when notifyCustomer is true: nothing is queued for the customer
    expect(created.filter((p) => p["notifyCustomer"] === true)).toHaveLength(0);
  });

  it("N2 a second NetOps id for the same open ref is a no-op without throwing (m3: lock 7301, never a bare onConflictDoNothing)", async () => {
    const r = request();
    expect((await create(r)).action).toBe("created");
    const twin = { ...r, ticketId: uuidv7() };
    expect(await create(twin)).toEqual({ action: "exists", ticketId: r.ticketId });
    expect(await ticket(twin.ticketId)).toBeUndefined();
    // concurrent twins: one ticket, no unique violation
    const c = request();
    const results = await Promise.all([create(c), create({ ...c, ticketId: uuidv7() })]);
    expect(results.map((x) => x.action).sort()).toEqual(["created", "exists"]);
    expect(await db.select({ id: schema.tickets.id }).from(schema.tickets).where(eq(schema.tickets.externalRef, `netops:${c.externalId}`))).toHaveLength(1);
  });

  it("N3 link_down → enlace/critica 'Internet caído en <sede>' with the site; resolution → recuperado, not notified", async () => {
    const r = request({ kind: "link_down", kindRaw: "wan_down", severity: "critical", title: "WAN caída", siteId: acc.siteId, siteName: undefined, detail: undefined });
    expect((await create(r)).action).toBe("created");
    expect(await ticket(r.ticketId)).toMatchObject({
      channel: "monitor",
      kind: "enlace",
      priority: "critica",
      subject: "Internet caído en TEST Sede principal",
      description: "WAN caída",
      siteId: acc.siteId,
      notifyCustomer: false,
    });
    // siteName absent from the event → resolved from the account's sites, and given to the ERP's NetOps panel
    const first = (await eventsOf(r.ticketId)).find((e) => e.kind === "sistema");
    expect(first?.data).toMatchObject({ externalId: r.externalId, kind: "link_down", kindRaw: "wan_down", siteName: "TEST Sede principal", startedAt: r.startedAt });
    const at = new Date().toISOString();
    const resolved = update(r, {
      action: "resuelto",
      at,
      note: "Resuelto en Vijor NetOps tras 12 min sin servicio.",
      resolution: { resolvedAt: at, durationMin: 12 },
    });
    expect(await apply(resolved)).toEqual({ action: "resolved" });
    expect(await ticket(r.ticketId)).toMatchObject({ status: "resuelto", resolutionCode: "recuperado", resolvedBy: "sistema", resolutionNote: resolved.note });
    const res = await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (p) => p["ticketId"] === r.ticketId);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ notifyCustomer: false, resolutionCode: "recuperado" });
    // the same update again (another delivery of NetOps) writes nothing
    expect(await apply(resolved)).toEqual({ action: "duplicate" });
    expect(await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (p) => p["ticketId"] === r.ticketId)).toHaveLength(1);
  });

  it("N4 a note is added once; resuelto resolves with alerta_resuelta and the label 'alerta resuelta en Vijor NetOps'", async () => {
    const r = request({ kind: "backup_failed", kindRaw: "backup_job_failed", severity: "warning", title: "Respaldo nocturno fallido" });
    await create(r);
    expect((await ticket(r.ticketId))?.priority).toBe("media");
    const note = update(r);
    expect(await apply(note)).toEqual({ action: "noted" });
    expect(await apply(note)).toEqual({ action: "duplicate" });
    expect((await eventsOf(r.ticketId)).filter((e) => e.body === note.note)).toHaveLength(1);
    expect((await ticket(r.ticketId))?.status).toBe("nuevo");

    expect(await apply(update(r, { action: "resuelto", note: "Resuelto en Vijor NetOps." }))).toEqual({ action: "resolved" });
    expect(await ticket(r.ticketId)).toMatchObject({ status: "resuelto", resolutionCode: "alerta_resuelta" });
    const estado = (await eventsOf(r.ticketId)).find((e) => e.kind === "estado" && e.data["to"] === "resuelto");
    expect(estado?.body).toBe("Resolución: alerta resuelta en Vijor NetOps");
  });

  it("N5 resuelto while a person works on it (esperando_cliente) → note only; on a cerrado ticket → note only, never reopened", async () => {
    const r = request();
    await create(r);
    await db.transaction((tx) => tickets.setStatus(tx, r.ticketId, { status: "esperando_cliente" }, desk));
    expect(await apply(update(r, { action: "resuelto", note: "Resuelto en Vijor NetOps." }))).toEqual({ action: "noted" });
    expect((await ticket(r.ticketId))?.status).toBe("esperando_cliente");

    await db.transaction((tx) => tickets.resolve(tx, r.ticketId, { resolutionCode: "resuelto_remoto" }, desk));
    await db.transaction((tx) => tickets.close(tx, r.ticketId, undefined, desk));
    const closedAt = (await ticket(r.ticketId))?.closedAt;
    const late = update(r, { action: "resuelto", at: new Date(Date.now() + 1_000).toISOString(), note: "NetOps volvió a reportar la resolución" });
    expect(await apply(late)).toEqual({ action: "noted" });
    expect(await ticket(r.ticketId)).toMatchObject({ status: "cerrado", resolutionCode: "resuelto_remoto", closedAt });
    expect((await eventsOf(r.ticketId)).filter((e) => e.body === late.note)).toHaveLength(1);
    expect(await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === r.ticketId && p["change"] === "reapertura")).toHaveLength(0);
  });

  it("N6 the carrier claim is a note with the claim data; an update for an unknown ticket is ignored", async () => {
    const r = request({ kind: "link_down", kindRaw: "wan_down", siteId: acc.siteId, siteName: "TEST Sucursal Norte" });
    await create(r);
    expect((await ticket(r.ticketId))?.subject).toBe("Internet caído en TEST Sucursal Norte");
    const claim = update(r, {
      action: "reclamo_operador",
      note: "Reclamo al operador registrado en Vijor NetOps: número TEST-CL-77. Se pidió al operador el crédito por el tiempo sin servicio.",
      claim: { claimNumber: "TEST-CL-77", creditRequested: true, siteId: acc.siteId },
    });
    expect(await apply(claim)).toEqual({ action: "noted" });
    const row = (await eventsOf(r.ticketId)).find((e) => e.body === claim.note);
    expect(row?.data).toMatchObject({ source: "netops", action: "reclamo_operador", claim: { claimNumber: "TEST-CL-77", creditRequested: true } });
    expect((await ticket(r.ticketId))?.status).toBe("nuevo");

    expect(await apply({ ...claim, ticketId: uuidv7(), externalId: "TEST-NO-desconocido" })).toEqual({ action: "ignored" });
  });

  it("N7 a request for an account without a contract is classified +sin_contrato; a security alert is never incidente_seguridad", async () => {
    const bare = await seedAccount(app, db, { withContract: false });
    try {
      const r = request({ accountId: bare.accountId, kind: "security_alert", kindRaw: "edr_detection", severity: "critical", title: "Detección de malware" });
      await create(r);
      const t = await ticket(r.ticketId);
      expect(t).toMatchObject({ kind: "alerta_rmm", priority: "alta", contractId: null });
      expect(t?.classification).toMatchObject({ rule: "netops:security_alert+sin_contrato" });
      const sec = await db.select().from(schema.securityIncidents).where(and(eq(schema.securityIncidents.ticketId, r.ticketId)));
      expect(sec).toHaveLength(0);
    } finally {
      await cleanup(db, [bare.accountId], testStart);
    }
  });
});
