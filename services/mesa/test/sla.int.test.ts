import type { INestApplication } from "@nestjs/common";
import { and, eq, like } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import { fromPanama } from "../src/domain/time.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, outboxPayloads, seedAccount } from "./support.js";

/** §12.3 S1–S5: dev evaluation 60/90/120 exactly once, pause/resume, local breach without contract, the sweep, holiday re-plan. */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
let noContract: TestAccount;
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };
const TEST_HOLIDAY = "2026-12-04";

async function ticket(id: string) {
  const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) });
  if (!t) throw new Error(`ticket ${id} missing`);
  return t;
}

const evaluate = (id: string, at: string) => request(app.getHttpServer()).post(`/api/v1/dev/tickets/${id}/sla/evaluate`).send({ at }).expect(200);

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  tickets = app.get(TicketsService);
  acc = await seedAccount(app, db);
  noContract = await seedAccount(app, db, { withContract: false });
  await db.delete(schema.holidays).where(and(eq(schema.holidays.day, TEST_HOLIDAY), like(schema.holidays.name, "TEST%")));
});

afterAll(async () => {
  await db.delete(schema.holidays).where(and(eq(schema.holidays.day, TEST_HOLIDAY), like(schema.holidays.name, "TEST%")));
  await cleanup(db, [acc.accountId, noContract.accountId], testStart);
  await app.close();
});

describe("SLA (§12.3)", () => {
  it("S1 dev evaluation at e60, e90 and the due + 1 min escalates and breaches exactly once", async () => {
    const created = await request(app.getHttpServer()).post("/api/v1/tickets").send({ subject: "TEST S1 sin respuesta", accountId: acc.accountId }).expect(201);
    const id: string = created.body.id;
    const sla = created.body.sla as { escalations: { level: number; at: string }[]; responseDueAt: string };
    const e60 = sla.escalations.find((e) => e.level === 60)!.at;
    const e90 = sla.escalations.find((e) => e.level === 90)!.at;
    const late = new Date(new Date(sla.responseDueAt).getTime() + 60_000).toISOString();

    expect((await evaluate(id, e60)).body).toMatchObject({ escalated: [60], breached: [] });
    expect((await evaluate(id, e90)).body).toMatchObject({ escalated: [90], breached: [] });
    const breach = (await evaluate(id, late)).body;
    expect(breach).toMatchObject({ escalated: [], breached: ["respuesta"], sla: { state: "incumplido", simulated: true } });
    expect((await evaluate(id, late)).body).toMatchObject({ escalated: [], breached: [] });

    const escalations = await outboxPayloads(db, "mesa.sla.escalado.v1", testStart, (p) => p["ticketId"] === id);
    expect(escalations.map((p) => [p["level"], p["escalatedTo"], p["simulated"]]).sort()).toEqual([
      [60, "coordinador", true],
      [90, "admin", true],
    ]);
    const breaches = await outboxPayloads(db, "mesa.sla.incumplido.v1", testStart, (p) => p["ticketId"] === id);
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ kind: "respuesta", contractId: acc.contractId, accountId: acc.accountId, simulated: true });
    const t = await ticket(id);
    expect(t.slaState.breached.respuesta).toBeTruthy();
    expect(t.slaState.simulated).toBe(true);
    const rows = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, id));
    expect(rows.filter((e) => e.kind === "escalado")).toHaveLength(2);
    expect(rows.filter((e) => e.kind === "sla")).toHaveLength(1);
  });

  it("S2 esperando_cliente freezes the clock; leaving it adds the paused business minutes and moves the due (N8)", async () => {
    const opened = fromPanama(2026, 11, 26, 10, 0); // Thursday
    const d = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST S2 pausa", accountId: acc.accountId, notifyCustomer: false }, desk, opened),
    );
    expect(d.sla.responseDueAt).toBe(fromPanama(2026, 11, 26, 12, 0).toISOString());
    await db.transaction((tx) => tickets.setStatus(tx, d.id, { status: "esperando_cliente" }, desk, fromPanama(2026, 11, 26, 10, 30)));
    const paused = await db.transaction((tx) => tickets.detail(tx, d.id, fromPanama(2026, 11, 26, 15, 0)));
    expect(paused.sla).toMatchObject({ state: "pausado", paused: true, remainingBusinessMin: null });
    await db.transaction((tx) => tickets.setStatus(tx, d.id, { status: "en_proceso" }, desk, fromPanama(2026, 11, 27, 9, 0)));
    const t = await ticket(d.id);
    expect(t.pausedMinutes).toBe(510);
    expect(t.pausedSince).toBeNull();
    expect(t.firstResponseDueAt?.toISOString()).toBe(fromPanama(2026, 11, 27, 10, 30).toISOString());
    expect(t.slaState.plan).toBe(1);
    const pausedEvent = await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === d.id && p["slaPaused"] === true);
    expect(pausedEvent).toHaveLength(1);
  });

  it("S3 without an active contract the breach stays local (N11)", async () => {
    const created = await request(app.getHttpServer())
      .post("/api/v1/tickets")
      .send({ subject: "TEST S3 sin contrato", accountId: noContract.accountId })
      .expect(201);
    const id: string = created.body.id;
    expect(created.body.classification.rule).toMatch(/\+sin_contrato$/);
    const late = new Date(new Date(created.body.sla.responseDueAt as string).getTime() + 60_000).toISOString();
    expect((await evaluate(id, late)).body).toMatchObject({ escalated: [60, 90], breached: ["respuesta"] });
    expect((await ticket(id)).slaState.unpublished).toEqual(["respuesta"]);
    expect(await outboxPayloads(db, "mesa.sla.incumplido.v1", testStart, (p) => p["ticketId"] === id)).toHaveLength(0);
    expect(await outboxPayloads(db, "mesa.sla.escalado.v1", testStart, (p) => p["ticketId"] === id)).toHaveLength(2);
  });

  it("S4 POST /jobs/sweep evaluates a ticket whose check is due", async () => {
    const d = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST S4 barrido", accountId: acc.accountId, notifyCustomer: false }, desk, fromPanama(2026, 11, 2, 10, 0)),
    );
    const before = await ticket(d.id);
    expect(before.nextSlaCheckAt!.getTime()).toBeLessThan(Date.now());
    const res = await request(app.getHttpServer()).post("/api/v1/jobs/sweep").send({}).expect(200);
    expect(res.body.evaluated).toBeGreaterThanOrEqual(1);
    const after = await ticket(d.id);
    expect(after.slaState.breached.respuesta).toBeTruthy();
    expect(Object.keys(after.slaState.escalated).sort()).toEqual(["60", "90"]);
    expect(after.nextSlaCheckAt).toBeNull();
  });

  it("S5 a holiday re-plans an open ticket in the same transaction; removing it re-plans back", async () => {
    const d = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST S5 feriado", accountId: acc.accountId, notifyCustomer: false }, desk, fromPanama(2026, 12, 3, 17, 0)),
    );
    expect(d.sla.responseDueAt).toBe(fromPanama(2026, 12, 4, 9, 0).toISOString());
    await request(app.getHttpServer()).post("/api/v1/holidays").send({ day: TEST_HOLIDAY, name: "TEST feriado" }).expect(201);
    await request(app.getHttpServer()).post("/api/v1/holidays").send({ day: TEST_HOLIDAY, name: "TEST feriado" }).expect(409);
    expect((await ticket(d.id)).firstResponseDueAt?.toISOString()).toBe(fromPanama(2026, 12, 5, 9, 0).toISOString());
    const removed = await request(app.getHttpServer()).delete(`/api/v1/holidays/${TEST_HOLIDAY}`).expect(200);
    expect(removed.body).toEqual({ removed: true });
    expect((await ticket(d.id)).firstResponseDueAt?.toISOString()).toBe(fromPanama(2026, 12, 4, 9, 0).toISOString());
  });

  it("S6 a reply or a pause just after the due, with no evaluation in between, records the respuesta breach in that transaction", async () => {
    const opened = fromPanama(2027, 9, 9, 10, 0); // Thursday: due 12:00; no sweep or job runs in the test process
    const late = new Date(fromPanama(2027, 9, 9, 12, 0).getTime() + 30_000);
    const replied = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST S6 respuesta tardía", accountId: acc.accountId, notifyCustomer: false }, desk, opened),
    );
    await db.transaction((tx) => tickets.addEvent(tx, replied.id, { kind: "mensaje", body: "TEST ya lo estamos revisando" }, desk, late));
    const r = await ticket(replied.id);
    expect(r.firstResponseAt?.getTime()).toBe(late.getTime());
    expect(r.slaState.breached.respuesta).toBe(late.toISOString());
    expect(r.nextSlaCheckAt).toBeNull();
    expect(await outboxPayloads(db, "mesa.sla.incumplido.v1", testStart, (p) => p["ticketId"] === replied.id && p["kind"] === "respuesta")).toHaveLength(1);

    const paused = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST S6 pausa tardía", accountId: acc.accountId, notifyCustomer: false }, desk, opened),
    );
    await db.transaction((tx) => tickets.setStatus(tx, paused.id, { status: "esperando_cliente" }, desk, late));
    expect((await ticket(paused.id)).slaState.breached.respuesta).toBe(late.toISOString());
    await db.transaction((tx) => tickets.resolve(tx, paused.id, { resolutionCode: "resuelto_remoto" }, desk, fromPanama(2027, 9, 10, 9, 0)));
    const resolved = await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (p) => p["ticketId"] === paused.id);
    expect(resolved[0]).toMatchObject({ slaOk: false, breached: { respuesta: true, sitio: false } });
    expect(await outboxPayloads(db, "mesa.sla.incumplido.v1", testStart, (p) => p["ticketId"] === paused.id)).toHaveLength(1);
  });
});
