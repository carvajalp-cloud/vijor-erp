import type { INestApplication } from "@nestjs/common";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, outboxEnvelopes, outboxPayloads, seedAccount } from "./support.js";

/** A2 «Reclamos y derechos del usuario»: claim numbers, the 10-business-day clock, the watch exactly once, the written answer. */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
const accounts: TestAccount[] = [];
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };
const http = () => request(app.getHttpServer());
/** Friday 2026-11-20, 10:00 Panamá → last business day Friday 2026-12-04, due 00:00 Saturday 2026-12-05. */
const RECEIVED = "2026-11-20T15:00:00.000Z";

async function manual(subject: string): Promise<string> {
  const t = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject, accountId: acc.accountId, notifyCustomer: false }, desk));
  return t.id;
}
const evaluate = (id: string, at: string) => http().post(`/api/v1/dev/claims/${id}/evaluate`).send({ at }).expect(200);
const avisos = (ticketId: string, stage?: string) => outboxPayloads(db, "mesa.reclamo.aviso.v1", testStart, (p) => p["ticketId"] === ticketId && (stage === undefined || p["stage"] === stage));

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  tickets = app.get(TicketsService);
  acc = await seedAccount(app, db);
  accounts.push(acc);
});

afterAll(async () => {
  await cleanup(
    db,
    accounts.map((a) => a.accountId),
    testStart,
  );
  await app.close();
});

describe("customer claims (A2)", () => {
  let rc1: string;

  it("RC1 marking a ticket as a claim: RC- number, due in 10 business days, idempotent, timeline entry", async () => {
    rc1 = await manual("TEST RC1 me cobraron dos veces el enlace");
    const res = await http().post(`/api/v1/tickets/${rc1}/claim`).send({ category: "facturacion", receivedAt: RECEIVED }).expect(201);
    expect(res.body).toMatchObject({ ticketId: rc1, channel: "manual", category: "facturacion", status: "abierto", receivedAt: RECEIVED, dueAt: "2026-12-05T05:00:00.000Z", noticesSent: [] });
    expect(res.body.number).toMatch(/^RC-2026-\d{4,}$/);
    const again = await http().post(`/api/v1/tickets/${rc1}/claim`).send({}).expect(201);
    expect(again.body.number).toBe(res.body.number);
    const timeline = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, rc1));
    expect(timeline.filter((e) => e.dedupeKey === `claim:${rc1}:registrado`)).toHaveLength(1);
    expect(timeline.find((e) => e.dedupeKey === `claim:${rc1}:registrado`)?.body).toBe(`Reclamo ${res.body.number} registrado: respuesta escrita a más tardar el viernes 4 de diciembre.`);
  });

  it("RC2 the watch: −3 business days, last day, overdue — each exactly once, with the ticket's correlation", async () => {
    const warn = await evaluate(rc1, "2026-12-02T13:00:00.000Z");
    expect(warn.body).toMatchObject({ emitted: ["por_vencer"], skipped: [], nextCheckAt: "2026-12-04T13:00:00.000Z" });
    expect((await evaluate(rc1, "2026-12-02T14:00:00.000Z")).body.emitted).toEqual([]); // idempotent
    expect((await evaluate(rc1, "2026-12-04T13:00:00.000Z")).body.emitted).toEqual(["ultimo_dia"]);
    expect((await evaluate(rc1, "2026-12-05T05:00:00.000Z")).body).toMatchObject({ emitted: ["vencido"], nextCheckAt: null });
    expect((await evaluate(rc1, "2026-12-09T15:00:00.000Z")).body.emitted).toEqual([]);
    for (const stage of ["por_vencer", "ultimo_dia", "vencido"]) expect(await avisos(rc1, stage)).toHaveLength(1);
    const [env] = await outboxEnvelopes(db, "mesa.reclamo.aviso.v1", testStart, (p) => p["ticketId"] === rc1 && p["stage"] === "por_vencer");
    const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, rc1) });
    expect(env!.correlationId).toBe(t!.correlationId);
    expect(env!.payload).toMatchObject({ accountId: acc.accountId, channel: "manual", businessDaysLeft: 3, dueAt: "2026-12-05T05:00:00.000Z", simulated: true, subject: "TEST RC1 me cobraron dos veces el enlace" });
  });

  it("RC3 a late watch sends only the overdue notice and skips the earlier stages", async () => {
    const id = await manual("TEST RC3 sin respuesta");
    await http().post(`/api/v1/tickets/${id}/claim`).send({ receivedAt: RECEIVED }).expect(201);
    const r = await evaluate(id, "2026-12-07T15:00:00.000Z");
    expect(r.body).toMatchObject({ emitted: ["vencido"], skipped: ["por_vencer", "ultimo_dia"], nextCheckAt: null });
    expect(await avisos(id)).toHaveLength(1);
    const view = await http().get(`/api/v1/tickets/${id}/claim`).expect(200);
    expect(view.body.noticesSent).toEqual(["vencido"]);
  });

  it("RC4 the written answer stops the clock; a closed claim never notifies; ASEP escalation is kept", async () => {
    const id = await manual("TEST RC4 lentitud del enlace");
    await http().post(`/api/v1/tickets/${id}/claim`).send({ category: "calidad", receivedAt: RECEIVED }).expect(201);
    await http().post(`/api/v1/tickets/${id}/claim/close`).send({}).expect(409); // not answered yet
    await http().post(`/api/v1/tickets/${id}/claim/response`).send({}).expect(400);
    // an answer sent earlier (after the receipt, never in the future) is registered with its own instant
    const ans = await http().post(`/api/v1/tickets/${id}/claim/response`).send({ text: "TEST Revisamos el enlace con el operador y te acreditamos el día.", respondedAt: "2026-11-20T20:00:00.000Z" }).expect(200);
    expect(ans.body).toMatchObject({ status: "respondido", display: "respondido", answeredOnTime: true, respondedAt: "2026-11-20T20:00:00.000Z" });
    expect((await evaluate(id, "2026-12-07T15:00:00.000Z")).body.emitted).toEqual([]);
    expect(await avisos(id)).toHaveLength(0);
    await http().post(`/api/v1/tickets/${id}/claim/response`).send({ text: "TEST otra" }).expect(409);
    const asep = await http().post(`/api/v1/tickets/${id}/claim/asep`).send({ note: "TEST el cliente presentó queja en la ASEP" }).expect(200);
    expect(asep.body).toMatchObject({ status: "escalado_asep", escalationNote: "TEST el cliente presentó queja en la ASEP" });
    const closed = await http().post(`/api/v1/tickets/${id}/claim/close`).send({}).expect(200);
    expect(closed.body.status).toBe("cerrado");
  });

  it("RC5 the list: traffic light, open counters, unknown claim 404", async () => {
    const list = await http().get("/api/v1/claims?status=abiertos").expect(200);
    const mine = (list.body.items as { ticketId: string; display: string }[]).filter((i) => i.ticketId === rc1);
    expect(mine).toHaveLength(1);
    expect(["en_plazo", "por_vencer", "vencido"]).toContain(mine[0]!.display);
    expect(list.body.counts.abiertos).toBeGreaterThanOrEqual(2);
    expect(list.body.counts.abiertos).toBe(list.body.counts.en_plazo + list.body.counts.por_vencer + list.body.counts.vencido);
    const counts = await http().get("/api/v1/claims/counts").expect(200);
    expect(counts.body).toEqual(list.body.counts);
    const other = await manual("TEST RC5 sin reclamo");
    await http().get(`/api/v1/tickets/${other}/claim`).expect(404);
    await http().post(`/api/v1/tickets/${other}/claim`).send({ receivedAt: "2099-01-01T00:00:00Z" }).expect(400);
  });
});
