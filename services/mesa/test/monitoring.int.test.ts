import type { INestApplication } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, meta, outboxPayloads, seedAccount } from "./support.js";

/** §12.3 M1–M4: monitoring tickets use the id pre-allocated by monitoreo (N1), are idempotent, reopen and resolve; cutover (N2). */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };

async function ticket(id: string) {
  return db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) });
}
async function eventsOf(id: string) {
  return db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, id));
}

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

describe("monitoring tickets (§12.3)", () => {
  it("M1 a critical alert opens a ticket with the pre-allocated id; a redelivery creates nothing; the resolution auto-resolves", async () => {
    const ticketId = uuidv7();
    const alertId = `TEST-${uuidv7()}`;
    const alert = {
      alertId,
      ticketId,
      accountId: acc.accountId,
      agentId: uuidv7(),
      rmmAgentId: "TEST-agent-srv",
      hostname: "TEST-SRV-ARCHIVOS",
      kind: "availability",
      severity: "critical" as const,
      message: "TEST-SRV-ARCHIVOS dejó de reportar",
      at: new Date().toISOString(),
      simulated: true,
    };
    expect(await db.transaction((tx) => tickets.fromAlert(tx, alert, meta()))).toEqual({ action: "created", ticketId });
    expect(await db.transaction((tx) => tickets.fromAlert(tx, alert, meta()))).toEqual({ action: "exists", ticketId });
    const t = await ticket(ticketId);
    expect(t).toMatchObject({ channel: "rmm", kind: "alerta_rmm", priority: "alta", notifyCustomer: false, externalRef: `rmm:${alertId}` });
    expect(t?.slaState.simulated).toBe(true);
    expect((await eventsOf(ticketId)).filter((e) => e.kind === "sistema")).toHaveLength(1);
    const created = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === ticketId);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ channel: "rmm", notifyCustomer: false });

    const resolved = { alertId, ticketId, accountId: acc.accountId, agentId: alert.agentId, hostname: alert.hostname, resolvedAt: new Date().toISOString(), resolvedBy: "rmm" as const, simulated: true };
    expect(await db.transaction((tx) => tickets.fromAlertResolved(tx, resolved, meta()))).toEqual({ action: "resolved" });
    expect(await ticket(ticketId)).toMatchObject({ status: "resuelto", resolutionCode: "alerta_resuelta", resolvedBy: "sistema" });
    const res = await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (p) => p["ticketId"] === ticketId);
    expect(res[0]).toMatchObject({ notifyCustomer: false, resolutionCode: "alerta_resuelta" });
    const resolution = (await eventsOf(ticketId)).find((e) => e.kind === "estado" && e.data["to"] === "resuelto");
    expect(resolution?.body).toBe("Resolución: alerta resuelta en el monitoreo"); // no raw codes on the ERP timeline
  });

  it("M2 backup failures: one ticket and an event per check; reopened from resuelto; a new ticket after cerrado; the replacement is reopened in the same episode", async () => {
    const ticketId = uuidv7();
    const agentId = uuidv7();
    const failure = (checkId: string) => ({
      ticketId,
      checkId,
      accountId: acc.accountId,
      agentId,
      rmmAgentId: "TEST-agent-backup",
      hostname: "TEST-SRV-RESPALDO",
      lastOkAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      lastCheckAt: new Date().toISOString(),
      detail: "TEST la tarea nocturna falló",
      consecutiveFailures: 1,
      maxAgeHours: 36,
    });
    const c1 = uuidv7();
    expect((await db.transaction((tx) => tickets.fromBackupFailure(tx, failure(c1), meta()))).action).toBe("created");
    expect((await db.transaction((tx) => tickets.fromBackupFailure(tx, failure(c1), meta()))).action).toBe("duplicate");
    expect(await db.transaction((tx) => tickets.fromBackupFailure(tx, failure(uuidv7()), meta()))).toEqual({ action: "appended", ticketId });
    expect(await ticket(ticketId)).toMatchObject({ kind: "alerta_rmm", priority: "alta", subject: "Respaldo fallido en TEST-SRV-RESPALDO", status: "nuevo" });
    expect((await eventsOf(ticketId)).filter((e) => e.kind === "sistema" && e.dedupeKey?.startsWith(`backup:${agentId}:`))).toHaveLength(2);

    await db.transaction((tx) => tickets.resolve(tx, ticketId, { resolutionCode: "resuelto_remoto" }, desk));
    expect(await db.transaction((tx) => tickets.fromBackupFailure(tx, failure(uuidv7()), meta()))).toEqual({ action: "reopened", ticketId });
    expect((await ticket(ticketId))?.status).toBe("en_proceso");
    const reopened = await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === ticketId && p["change"] === "reapertura");
    expect(reopened).toHaveLength(1);

    await db.transaction((tx) => tickets.resolve(tx, ticketId, { resolutionCode: "resuelto_remoto" }, desk));
    await db.transaction((tx) => tickets.close(tx, ticketId, undefined, desk));
    const fresh = await db.transaction((tx) => tickets.fromBackupFailure(tx, failure(uuidv7()), meta()));
    expect(fresh.action).toBe("created");
    expect(fresh.ticketId).not.toBe(ticketId);
    expect((await ticket(fresh.ticketId))?.externalRef).toBe(`backup:${agentId}`);

    // Same episode (monitoreo keeps sending the first ticketId): the replacement is the ticket a repeat reopens from
    // resuelto (decision 17); another ticket opens only when the replacement is cerrado too.
    await db.transaction((tx) => tickets.resolve(tx, fresh.ticketId, { resolutionCode: "resuelto_remoto" }, desk));
    expect(await db.transaction((tx) => tickets.fromBackupFailure(tx, failure(uuidv7()), meta()))).toEqual({ action: "reopened", ticketId: fresh.ticketId });
    expect((await ticket(fresh.ticketId))?.status).toBe("en_proceso");
    expect((await ticket(ticketId))?.status).toBe("cerrado");
    await db.transaction((tx) => tickets.resolve(tx, fresh.ticketId, { resolutionCode: "resuelto_remoto" }, desk));
    await db.transaction((tx) => tickets.close(tx, fresh.ticketId, undefined, desk));
    const third = await db.transaction((tx) => tickets.fromBackupFailure(tx, failure(uuidv7()), meta()));
    expect(third.action).toBe("created");
    expect([ticketId, fresh.ticketId]).not.toContain(third.ticketId);
    expect(await db.select({ id: schema.tickets.id }).from(schema.tickets).where(eq(schema.tickets.externalRef, `backup:${agentId}`))).toHaveLength(3);

    // A new episode (monitoreo cleared the ref after a healthy check, so a new ticketId) never reopens the resolved
    // ticket of an earlier episode: replacements are looked up only among tickets opened after the closed one.
    await db.transaction((tx) => tickets.resolve(tx, third.ticketId, { resolutionCode: "resuelto_remoto" }, desk));
    const episode = uuidv7();
    const next = (checkId: string) => ({ ...failure(checkId), ticketId: episode });
    expect(await db.transaction((tx) => tickets.fromBackupFailure(tx, next(uuidv7()), meta()))).toEqual({ action: "created", ticketId: episode });
    await db.transaction((tx) => tickets.resolve(tx, episode, { resolutionCode: "resuelto_remoto" }, desk));
    await db.transaction((tx) => tickets.close(tx, episode, undefined, desk));
    const afterClose = await db.transaction((tx) => tickets.fromBackupFailure(tx, next(uuidv7()), meta()));
    expect(afterClose.action).toBe("created");
    expect([third.ticketId, episode]).not.toContain(afterClose.ticketId);
    expect((await ticket(third.ticketId))?.status).toBe("resuelto");
  });

  it("M3 a link incident opens an enlace/critica ticket, recovery resolves it, a flap reopens it, a flap after the close opens a new one", async () => {
    const ticketId = uuidv7();
    const incidentId = uuidv7();
    const down = {
      ticketId,
      incidentId,
      monitorId: uuidv7(),
      accountId: acc.accountId,
      siteId: acc.siteId,
      siteName: "TEST Sede principal",
      target: "http://127.0.0.1:9/",
      method: "http" as const,
      downAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      detectedAt: new Date().toISOString(),
      consecutiveFailures: 3,
      reopened: false,
    };
    expect(await db.transaction((tx) => tickets.fromLinkDown(tx, down, meta()))).toEqual({ action: "created", ticketId });
    expect(await ticket(ticketId)).toMatchObject({
      channel: "monitor",
      kind: "enlace",
      priority: "critica",
      subject: "Internet caído en TEST Sede principal",
      externalRef: `link:${incidentId}`,
      notifyCustomer: false,
      siteId: acc.siteId,
    });
    expect((await ticket(ticketId))?.link).toMatchObject({ incidentId, target: down.target });
    // F11.4 "present and open → event only": a redelivered down is noted once (dedupe per detectedAt), never a second ticket.
    for (let i = 0; i < 2; i++) {
      expect(await db.transaction((tx) => tickets.fromLinkDown(tx, down, meta()))).toEqual({ action: "noted", ticketId });
    }
    expect(await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === ticketId)).toHaveLength(1);
    expect((await eventsOf(ticketId)).filter((e) => e.dedupeKey === `link:${incidentId}:down:${down.detectedAt}`)).toHaveLength(1);

    const up = {
      ticketId,
      incidentId,
      monitorId: down.monitorId,
      accountId: acc.accountId,
      siteId: acc.siteId,
      siteName: down.siteName,
      target: down.target,
      downAt: down.downAt,
      upAt: new Date().toISOString(),
      downtimeMin: 5,
    };
    expect(await db.transaction((tx) => tickets.fromLinkRecovered(tx, up, meta()))).toEqual({ action: "resolved" });
    const resolved = await ticket(ticketId);
    expect(resolved).toMatchObject({ status: "resuelto", resolutionCode: "recuperado", resolvedBy: "sistema" });
    expect(resolved?.link).toMatchObject({ upAt: up.upAt, downtimeMin: 5 });

    const flap = await db.transaction((tx) => tickets.fromLinkDown(tx, { ...down, reopened: true, detectedAt: new Date().toISOString() }, meta()));
    expect(flap).toEqual({ action: "reopened", ticketId });
    expect((await ticket(ticketId))?.status).toBe("en_proceso");
    expect((await ticket(ticketId))?.link?.upAt).toBeUndefined();

    // A flap after staff closed the ticket (cerrado is final): the incident keeps its first ticketId in every
    // event, so mesa opens a new ticket with a fresh id and the same ref, and the recovery resolves that one.
    expect(await db.transaction((tx) => tickets.fromLinkRecovered(tx, { ...up, upAt: new Date().toISOString() }, meta()))).toEqual({ action: "resolved" });
    await db.transaction((tx) => tickets.close(tx, ticketId, undefined, desk));
    const again = { ...down, reopened: true, detectedAt: new Date(Date.now() + 1_000).toISOString() };
    const afterClose = await db.transaction((tx) => tickets.fromLinkDown(tx, again, meta()));
    expect(afterClose.action).toBe("created");
    expect(afterClose.ticketId).not.toBe(ticketId);
    const fresh = await ticket(afterClose.ticketId);
    expect(fresh).toMatchObject({ status: "nuevo", channel: "monitor", kind: "enlace", priority: "critica", externalRef: `link:${incidentId}`, notifyCustomer: false });
    expect(fresh?.link).toMatchObject({ incidentId, target: down.target });
    expect((await ticket(ticketId))?.status).toBe("cerrado");
    expect((await eventsOf(ticketId)).filter((e) => e.dedupeKey === `link:${incidentId}:down:${again.detectedAt}`)).toHaveLength(1);
    const createdAgain = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === afterClose.ticketId);
    expect(createdAgain[0]).toMatchObject({ channel: "monitor", kind: "enlace", externalRef: `link:${incidentId}`, notifyCustomer: false });
    // a redelivered down finds the open ticket of the incident: noted, never a third ticket
    expect(await db.transaction((tx) => tickets.fromLinkDown(tx, again, meta()))).toEqual({ action: "noted", ticketId: afterClose.ticketId });
    expect(await db.select({ id: schema.tickets.id }).from(schema.tickets).where(eq(schema.tickets.externalRef, `link:${incidentId}`))).toHaveLength(2);
    const recovered = { ...up, upAt: new Date(Date.now() + 2_000).toISOString(), downtimeMin: 1 };
    expect(await db.transaction((tx) => tickets.fromLinkRecovered(tx, recovered, meta()))).toEqual({ action: "resolved" });
    expect(await ticket(afterClose.ticketId)).toMatchObject({ status: "resuelto", resolutionCode: "recuperado", resolvedBy: "sistema" });
    expect((await ticket(afterClose.ticketId))?.link).toMatchObject({ upAt: recovered.upAt, downtimeMin: 1 });
    expect((await ticket(ticketId))?.status).toBe("cerrado");
  });

  it("M4 a monitoring event that occurred before the cutover creates nothing (N2)", async () => {
    const ticketId = uuidv7();
    const old = meta(new Date(0));
    const alert = {
      alertId: `TEST-${uuidv7()}`,
      ticketId,
      accountId: acc.accountId,
      agentId: uuidv7(),
      rmmAgentId: "TEST-agent-old",
      hostname: "TEST-PC-VIEJA",
      kind: "availability",
      severity: "critical" as const,
      message: "TEST alerta vieja",
      at: new Date(0).toISOString(),
      simulated: true,
    };
    expect((await db.transaction((tx) => tickets.fromAlert(tx, alert, old))).action).toBe("skipped");
    expect(await ticket(ticketId)).toBeUndefined();
  });
});
