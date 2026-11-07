import type { INestApplication } from "@nestjs/common";
import type { CuentaActualizada, PayloadOf } from "@vijor/events";
import { and, eq, inArray } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ReadModelService } from "../src/application/read-model.service.js";
import { SlaService } from "../src/application/sla.service.js";
import { TicketsService } from "../src/application/tickets.service.js";
import { REACTIVATED_TICKET_NOTE, SUSPENDED_TICKET_NOTE, suspensionKeys } from "../src/domain/contract.js";
import { addBusinessMinutes } from "../src/domain/sla.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, meta, outboxPayloads, seedAccount, waMessage } from "./support.js";

/**
 * Phase 4 (CONTRACT §7.3 / P17, §17 M4): while the account is suspended for non-payment a new ticket is SLA-exempt with
 * the internal note, an older ticket's breach is recorded but not published, visits answer 409 `cuenta_suspendida`
 * and the security notices are unaffected; the reactivation restarts the clock of the noted tickets only.
 */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let sla: SlaService;
let rm: ReadModelService;
let acc: TestAccount;
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };
const http = () => request(app.getHttpServer());
const MINUTE = 60_000;

const ticketRow = async (id: string) => (await db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) }))!;
const notes = (id: string) => db.select().from(schema.ticketEvents).where(and(eq(schema.ticketEvents.ticketId, id), eq(schema.ticketEvents.kind, "nota")));

/** `clientes.cuenta.actualizada {reason "estado"}` for the seeded account with the given status (contracts untouched). */
async function statusSnapshot(status: "activo" | "suspendido"): Promise<PayloadOf<typeof CuentaActualizada>> {
  const a = (await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, acc.accountId) }))!;
  return {
    accountId: a.accountId,
    company: a.company,
    ruc: a.ruc ?? "TEST-155",
    dv: "00",
    billingEmail: a.billingEmail ?? "test@vijor.test",
    whatsapp: a.whatsapp ?? acc.whatsapp,
    status,
    contacts: a.contacts.map((c) => ({ ...c, portalAccess: false })),
    sites: a.sites,
    contracts: [],
    reason: "estado",
  };
}

async function manual(subject: string): Promise<string> {
  const t = await db.transaction((tx) => tickets.createManual(tx, { channel: "manual", subject, accountId: acc.accountId, notifyCustomer: false }, desk));
  return t.id;
}

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  tickets = app.get(TicketsService);
  sla = app.get(SlaService);
  rm = app.get(ReadModelService);
  acc = await seedAccount(app, db, { responseMin: 120 });
});

afterAll(async () => {
  await cleanup(db, [acc.accountId], testStart);
  await app.close();
});

describe("suspended account (Phase 4 P17, §17 M4)", () => {
  let older: string;
  let waTicket: string;
  let securityTicket: string;
  let otherExempt: string;
  let reactivatedAt: Date;

  it("SU1 suspension: a new WhatsApp ticket is numbered, SLA-exempt, carries the internal note and shows accountStatus suspendido", async () => {
    older = await manual("TEST SU1 anterior a la suspensión");
    expect((await ticketRow(older)).slaExempt).toBe(false);

    await db.transaction(async (tx) => rm.applyAccountUpdated(tx, await statusSnapshot("suspendido"), meta(new Date())));
    expect((await db.query.accountRm.findFirst({ where: eq(schema.accountRm.accountId, acc.accountId) }))?.status).toBe("suspendido");

    const msg = waMessage(acc, "TEST SU1 la impresora no imprime");
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, msg, meta()));
    expect(r.action).toBe("created");
    waTicket = r.ticketId!;
    const row = await ticketRow(waTicket);
    expect(row.number).toMatch(/^TK-\d{4}-\d{4,}$/);
    expect(row).toMatchObject({ slaExempt: true, slaClockStartsAt: null, firstResponseDueAt: null, nextSlaCheckAt: null });
    const n = await notes(waTicket);
    expect(n.map((e) => [e.body, e.direction, e.authorKind, e.dedupeKey])).toEqual([[SUSPENDED_TICKET_NOTE, "internal", "sistema", suspensionKeys.exempt(waTicket)]]);

    const detail = (await http().get(`/api/v1/tickets/${waTicket}`).expect(200)).body;
    expect(detail).toMatchObject({ accountStatus: "suspendido", sla: { exempt: true, state: "exento" } });
    const list = (await http().get(`/api/v1/tickets?accountId=${acc.accountId}`).expect(200)).body as { id: string; accountStatus: string }[];
    expect(list.find((t) => t.id === waTicket)?.accountStatus).toBe("suspendido");
    const created = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === waTicket);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ slaExempt: true, channel: "whatsapp" });

    // a ticket exempt for another reason gets no suspension note (the reactivation must leave it alone)
    otherExempt = uuidv7();
    await db.transaction((tx) =>
      tickets.createTicket(
        tx,
        {
          id: otherExempt,
          channel: "manual",
          kind: "solicitud",
          priority: "baja",
          subject: "TEST SU1 exento por otra razón",
          accountId: acc.accountId,
          notifyCustomer: false,
          openedAt: new Date(),
          slaExempt: true,
          correlationId: uuidv7(),
          createdBy: "TEST",
        },
        [],
        { emit: false },
        new Date(),
      ),
    );
    expect(await notes(otherExempt)).toHaveLength(0);
  });

  it("SU2 an older ticket's breach during the suspension is recorded on the ticket, not published", async () => {
    const before = await ticketRow(older);
    const late = new Date(before.firstResponseDueAt!.getTime() + MINUTE);
    const r = await db.transaction((tx) => sla.evaluate(tx, older, late));
    expect(r?.breached).toEqual(["respuesta"]);
    const after = await ticketRow(older);
    expect(after.slaState.breached.respuesta).toBeTruthy();
    expect(after.slaState.unpublished).toEqual(["respuesta"]);
    const ev = (await db.select().from(schema.ticketEvents).where(and(eq(schema.ticketEvents.ticketId, older), eq(schema.ticketEvents.kind, "sla"))))[0];
    expect(ev?.data).toMatchObject({ kind: "respuesta", published: false, reason: "cuenta_suspendida", simulated: false });
    expect(await outboxPayloads(db, "mesa.sla.incumplido.v1", testStart, (p) => p["ticketId"] === older)).toHaveLength(0);
  });

  it("SU3 scheduling a support visit → 409 cuenta_suspendida, nothing booked", async () => {
    const res = await http().post(`/api/v1/tickets/${waTicket}/visits`).send({ siteId: acc.siteId }).expect(409);
    expect(res.body.errors[0]).toMatchObject({
      code: "cuenta_suspendida",
      message: "La cuenta está suspendida por falta de pago: no se agendan visitas hasta que se reactive.",
    });
    expect(await db.select().from(schema.visits).where(eq(schema.visits.ticketId, waTicket))).toHaveLength(0);
  });

  it("SU4 a security incident keeps its 72-h notice while the account is suspended", async () => {
    securityTicket = await manual("TEST SU4 entraron al correo");
    expect((await ticketRow(securityTicket)).slaExempt).toBe(true);
    await http().post(`/api/v1/tickets/${securityTicket}/security`).send({ detectedBy: "personal" }).expect(201);
    const avisos = await outboxPayloads(db, "mesa.incidente_seguridad.aviso.v1", testStart, (p) => p["ticketId"] === securityTicket && p["stage"] === "confirmado");
    expect(avisos).toHaveLength(1);
  });

  it("SU5 reactivation: the noted tickets lose the exemption and their clock starts at the reactivation instant; others untouched", async () => {
    reactivatedAt = new Date();
    const r = await db.transaction(async (tx) => rm.applyAccountUpdated(tx, await statusSnapshot("activo"), meta(reactivatedAt)));
    expect(r).toMatchObject({ applied: true, reactivated: 2 });

    const cal = await db.transaction((tx) => sla.calendar(tx));
    for (const id of [waTicket, securityTicket]) {
      const t = await ticketRow(id);
      expect(t.slaExempt).toBe(false);
      expect(t.slaClockStartsAt?.toISOString()).toBe(reactivatedAt.toISOString());
      expect(t.slaPolicyCode).not.toBeNull();
      const expectedDue = addBusinessMinutes(reactivatedAt, 120, cal).getTime();
      expect(Math.abs(t.firstResponseDueAt!.getTime() - expectedDue)).toBeLessThan(MINUTE);
      expect(t.nextSlaCheckAt).not.toBeNull();
      expect(t.slaState.plan).toBeGreaterThanOrEqual(1);
      const n = await notes(id);
      expect(n.find((e) => e.dedupeKey === suspensionKeys.reactivated(id))?.body).toBe(REACTIVATED_TICKET_NOTE);
    }
    const detail = (await http().get(`/api/v1/tickets/${waTicket}`).expect(200)).body;
    expect(detail).toMatchObject({ accountStatus: "activo", sla: { exempt: false } });
    expect(["en_curso", "en_riesgo"]).toContain(detail.sla.state);
    expect(detail.sla.breached).toEqual({ respuesta: null, sitio: null });

    const other = await ticketRow(otherExempt);
    expect(other.slaExempt).toBe(true);
    expect(await notes(otherExempt)).toHaveLength(0);
    expect((await ticketRow(older)).slaState.unpublished).toEqual(["respuesta"]);

    // redelivery of the same snapshot: already activo → nothing restarts twice
    const again = await db.transaction(async (tx) => rm.applyAccountUpdated(tx, await statusSnapshot("activo"), meta(reactivatedAt)));
    expect(again.reactivated).toBeUndefined();
    const reNotes = await db
      .select()
      .from(schema.ticketEvents)
      .where(inArray(schema.ticketEvents.dedupeKey, [suspensionKeys.reactivated(waTicket), suspensionKeys.reactivated(securityTicket)]));
    expect(reNotes).toHaveLength(2);
  });

  it("SU6 after the reactivation a new WhatsApp ticket has a running SLA and no note; visits are allowed again", async () => {
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, waMessage(acc, "TEST SU6 otra consulta"), meta()));
    expect(r.action).toBe("created");
    const t = await ticketRow(r.ticketId!);
    expect(t.slaExempt).toBe(false);
    expect(t.firstResponseDueAt).not.toBeNull();
    expect(await notes(r.ticketId!)).toHaveLength(0);
    const res = await http().post(`/api/v1/tickets/${waTicket}/visits`).send({ siteId: acc.siteId });
    expect(res.status).not.toBe(500);
    if (res.status === 409) expect(res.body.errors[0].code).not.toBe("cuenta_suspendida");
  });
});
