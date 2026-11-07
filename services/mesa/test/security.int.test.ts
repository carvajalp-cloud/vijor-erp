import type { INestApplication } from "@nestjs/common";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import { classify } from "../src/domain/classify.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type MesaTestDb, type TestAccount, bootMesa, cleanup, cleanupLeftovers, meta, outboxEnvelopes, outboxPayloads, seedAccount, waMessage } from "./support.js";

/** A1 §6.2 SEC1–SEC8: the security incident kind, the 72-hour clock exactly once, the guards and the internal hint. */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
const accounts: TestAccount[] = [];
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };
const HOUR = 3_600_000;
const http = () => request(app.getHttpServer());

async function manual(subject: string, withAccount = true): Promise<string> {
  const t = await db.transaction((tx) =>
    tickets.createManual(tx, { channel: "manual", subject, ...(withAccount ? { accountId: acc.accountId } : {}), notifyCustomer: false }, desk),
  );
  return t.id;
}
const ticketRow = async (id: string) => (await db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) }))!;
const recordRow = (id: string) => db.query.securityIncidents.findFirst({ where: eq(schema.securityIncidents.ticketId, id) });
const avisos = (ticketId: string, stage?: string) =>
  outboxPayloads(db, "mesa.incidente_seguridad.aviso.v1", testStart, (p) => p["ticketId"] === ticketId && (stage === undefined || p["stage"] === stage));
const evaluate = (id: string, at: Date) => http().post(`/api/v1/dev/tickets/${id}/security/evaluate`).send({ at: at.toISOString() }).expect(200);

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

describe("security incident (A1 §5.2)", () => {
  let sec1: string;
  let knownAt: Date;

  it("SEC1 confirm → incidente_seguridad/crítica, record with deadline = known + 72 h, aviso confirmado and clasificacion with the ticket's correlation", async () => {
    sec1 = await manual("TEST SEC1 correo con enlaces extraños");
    const res = await http()
      .post(`/api/v1/tickets/${sec1}/security`)
      .send({ detectedBy: "cliente", summary: "TEST alguien entró al correo", measures: "TEST cambiamos la clave", dataCategories: ["correo", "contactos"] })
      .expect(201);
    expect(res.body).toMatchObject({ kind: "incidente_seguridad", priority: "critica" });
    expect(res.body.security).toMatchObject({ status: "abierto", detectedBy: "cliente", display: "en_plazo", dataCategories: ["correo", "contactos"], personalData: "por_determinar" });
    knownAt = new Date(res.body.security.knownAt);
    expect(new Date(res.body.security.deadlineAt).getTime()).toBe(knownAt.getTime() + 72 * HOUR);
    const row = await ticketRow(sec1);
    const notice = await outboxEnvelopes(db, "mesa.incidente_seguridad.aviso.v1", testStart, (p) => p["ticketId"] === sec1 && p["stage"] === "confirmado");
    expect(notice).toHaveLength(1);
    expect(notice[0]!.correlationId).toBe(row.correlationId);
    expect(notice[0]!.payload).toMatchObject({ accountId: acc.accountId, hoursLeft: 72, personalData: "por_determinar", simulated: false, summary: "TEST alguien entró al correo" });
    const clas = await outboxEnvelopes(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === sec1 && p["change"] === "clasificacion");
    expect(clas).toHaveLength(1);
    expect(clas[0]!.payload).toMatchObject({ kind: "incidente_seguridad", priority: "critica" });
    expect(clas[0]!.correlationId).toBe(row.correlationId);
    const list = await http().get(`/api/v1/tickets?kind=incidente_seguridad&accountId=${acc.accountId}`).expect(200);
    const item = list.body.find((t: { id: string }) => t.id === sec1);
    expect(item?.security).toMatchObject({ display: "en_plazo", deadlineAt: res.body.security.deadlineAt });
    expect(item?.security.hoursLeft).toBeGreaterThanOrEqual(71);
  });

  it("SEC2 confirm again → 409 security_exists; no account → 409 sin_cuenta; knownAt future or 31 days before → 400 known_at_invalid", async () => {
    expect((await http().post(`/api/v1/tickets/${sec1}/security`).send({ detectedBy: "personal" }).expect(409)).body.errors[0].code).toBe("security_exists");
    const orphan = await manual("TEST SEC2 sin cuenta", false);
    expect((await http().post(`/api/v1/tickets/${orphan}/security`).send({ detectedBy: "personal" }).expect(409)).body.errors[0].code).toBe("sin_cuenta");
    const other = await manual("TEST SEC2 fechas");
    const opened = (await ticketRow(other)).openedAt;
    const future = await http().post(`/api/v1/tickets/${other}/security`).send({ detectedBy: "personal", knownAt: new Date(Date.now() + 10 * 60_000).toISOString() }).expect(400);
    expect(future.body.errors[0].code).toBe("known_at_invalid");
    const old = await http().post(`/api/v1/tickets/${other}/security`).send({ detectedBy: "personal", knownAt: new Date(opened.getTime() - 31 * 24 * HOUR).toISOString() }).expect(400);
    expect(old.body.errors[0].message).toBe("La fecha no puede ser futura ni más de 30 días anterior a la apertura del ticket");
    expect(await recordRow(other)).toBeUndefined();
  });

  it("SEC3 dev evaluate at known + 24 h 1 min → exactly one recordatorio_24h; again → none; + 48 h, + 66 h, + 72 h → one aviso each", async () => {
    const first = await evaluate(sec1, new Date(knownAt.getTime() + 24 * HOUR + 60_000));
    expect(first.body.emitted).toEqual(["recordatorio_24h"]);
    expect(first.body.nextCheckAt).toBe(new Date(knownAt.getTime() + 48 * HOUR).toISOString());
    expect((await evaluate(sec1, new Date(knownAt.getTime() + 24 * HOUR + 60_000))).body.emitted).toEqual([]);
    expect((await evaluate(sec1, new Date(knownAt.getTime() + 48 * HOUR))).body.emitted).toEqual(["recordatorio_48h"]);
    expect((await evaluate(sec1, new Date(knownAt.getTime() + 66 * HOUR))).body.emitted).toEqual(["alerta_66h"]);
    const last = await evaluate(sec1, new Date(knownAt.getTime() + 72 * HOUR));
    expect(last.body.emitted).toEqual(["vencido"]);
    expect(last.body.nextCheckAt).toBeNull();
    expect(last.body.security).toMatchObject({ display: "vencido", simulated: true });
    for (const stage of ["recordatorio_24h", "recordatorio_48h", "alerta_66h", "vencido"]) {
      const rows = await avisos(sec1, stage);
      expect(rows, stage).toHaveLength(1);
      expect(rows[0]).toMatchObject({ simulated: true });
    }
    await http().post(`/api/v1/dev/tickets/${await manual("TEST SEC3 sin registro")}/security/evaluate`).send({ at: new Date().toISOString() }).expect(404);
  });

  it("SEC4 POST /jobs/sweep picks a record whose stage is due", async () => {
    const id = await manual("TEST SEC4 barrido");
    await http().post(`/api/v1/tickets/${id}/security`).send({ detectedBy: "personal" }).expect(201);
    const back = new Date(Date.now() - 24 * HOUR - 60_000);
    await db
      .update(schema.securityIncidents)
      .set({ knownAt: back, deadlineAt: new Date(back.getTime() + 72 * HOUR), nextCheckAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.securityIncidents.ticketId, id));
    const res = await http().post("/api/v1/jobs/sweep").send({}).expect(200);
    expect(res.body.securityNotices).toBeGreaterThanOrEqual(1);
    expect(typeof res.body.extraVisitsExpired).toBe("number");
    const r = await recordRow(id);
    expect(r?.state.sent["recordatorio_24h"]).toBeTruthy();
    expect(r?.nextCheckAt?.getTime()).toBe(back.getTime() + 48 * HOUR);
    expect(await avisos(id, "recordatorio_24h")).toHaveLength(1);
  });

  it("SEC5 guards: close while open → 409 security_open; PATCH kind → 400 / 409; security close needs a note, then no notice and the ticket closes", async () => {
    await http().post(`/api/v1/tickets/${sec1}/resolve`).send({ resolutionCode: "resuelto_remoto" }).expect(200);
    expect((await http().post(`/api/v1/tickets/${sec1}/close`).send({}).expect(409)).body.errors[0].code).toBe("security_open");
    expect((await http().patch(`/api/v1/tickets/${sec1}`).send({ kind: "incidente_seguridad" }).expect(400)).body.errors[0].code).toBe("use_security_endpoint");
    const other = await manual("TEST SEC5 tipo");
    expect((await http().patch(`/api/v1/tickets/${other}`).send({ kind: "incidente_seguridad" }).expect(400)).body.errors[0].code).toBe("use_security_endpoint");
    const reopenedKind = await manual("TEST SEC5 abierto");
    await http().post(`/api/v1/tickets/${reopenedKind}/security`).send({ detectedBy: "personal" }).expect(201);
    expect((await http().patch(`/api/v1/tickets/${reopenedKind}`).send({ kind: "solicitud" }).expect(409)).body.errors[0].code).toBe("security_open");

    await http().patch(`/api/v1/tickets/${sec1}/security`).send({ personalData: "no", affectedEstimate: 3 }).expect(200);
    expect((await http().patch(`/api/v1/tickets/${sec1}/security`).send({}).expect(400)).body).toBeTruthy();
    await http().post(`/api/v1/tickets/${sec1}/security/close`).send({ reason: "no_aplica" }).expect(400);
    const future = await http()
      .post(`/api/v1/tickets/${sec1}/security/close`)
      .send({ reason: "notificado_por_cliente", note: "TEST ya avisó", customerReportedAt: new Date(Date.now() + HOUR).toISOString() })
      .expect(400);
    expect(future.body.errors[0].code).toBe("known_at_invalid");
    const before = (await avisos(sec1)).length;
    const closed = await http().post(`/api/v1/tickets/${sec1}/security/close`).send({ reason: "no_aplica", note: "TEST no hubo datos personales" }).expect(200);
    expect(closed.body.security).toMatchObject({ status: "cerrado", display: "cerrado", closedReason: "no_aplica", closeNote: "TEST no hubo datos personales", affectedEstimate: 3, personalData: "no" });
    expect((await http().post(`/api/v1/tickets/${sec1}/security/close`).send({ reason: "no_aplica", note: "otra vez" }).expect(409)).body.errors[0].code).toBe("security_closed");
    expect((await http().patch(`/api/v1/tickets/${sec1}/security`).send({ summary: "tarde" }).expect(409)).body.errors[0].code).toBe("security_closed");
    expect((await evaluate(sec1, new Date(knownAt.getTime() + 100 * HOUR))).body.emitted).toEqual([]);
    expect(await avisos(sec1)).toHaveLength(before);
    await http().post(`/api/v1/tickets/${sec1}/close`).send({}).expect(200);
    const unknown = await manual("TEST SEC5 sin incidente");
    expect((await http().patch(`/api/v1/tickets/${unknown}/security`).send({ summary: "x" }).expect(404)).body.errors[0].code).toBe("security_unknown");
    expect((await http().post(`/api/v1/tickets/${unknown}/security/close`).send({ reason: "no_aplica", note: "nada" }).expect(404)).body.errors[0].code).toBe("security_unknown");
  });

  it("SEC6 confirm with knownAt = now − 80 h → 24/48/66 skipped, avisos confirmado + vencido at once", async () => {
    const id = await manual("TEST SEC6 conocido hace días");
    const known = new Date(Date.now() - 80 * HOUR);
    const res = await http().post(`/api/v1/tickets/${id}/security`).send({ detectedBy: "personal", knownAt: known.toISOString(), personalData: "si" }).expect(201);
    const notices = res.body.security.notices as { stage: string; at: string | null; skipped: boolean }[];
    expect(notices.filter((n) => n.skipped).map((n) => n.stage)).toEqual(["recordatorio_24h", "recordatorio_48h", "alerta_66h"]);
    expect(notices.filter((n) => n.at !== null).map((n) => n.stage)).toEqual(["confirmado", "vencido"]);
    expect(res.body.security.display).toBe("vencido");
    expect((await avisos(id)).map((p) => p["stage"]).sort()).toEqual(["confirmado", "vencido"]);
    expect((await recordRow(id))?.nextCheckAt).toBeNull();
  });

  it("SEC7 a WhatsApp ticket with a hint keeps classify()'s kind and priority and records suspectedSecurity (event + timeline)", async () => {
    const text = "Nos hackearon el correo y están enviando correos falsos";
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, waMessage(acc, text), meta()));
    expect(r.action).toBe("created");
    const t = await ticketRow(r.ticketId!);
    const c = classify({ text });
    expect(t).toMatchObject({ kind: c.kind, priority: c.priority });
    expect(t.classification?.suspectedSecurity).toBe("nos hackearon");
    const timeline = await db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, t.id));
    expect(timeline.find((e) => e.dedupeKey === `sec:${t.id}:hint`)?.body).toBe("Posible incidente de seguridad: «nos hackearon»");
    const created = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === t.id);
    expect(created[0]).toMatchObject({ classification: { suspectedSecurity: "nos hackearon", auto: true } });
    const detail = await http().get(`/api/v1/tickets/${t.id}`).expect(200);
    expect(detail.body.classification.suspectedSecurity).toBe("nos hackearon");
    expect(detail.body.security).toBeNull();
  });

  it("SEC8 a follow-up with a hint on an open printer ticket → actualizado {mensaje_cliente, suspectedSecurity} once", async () => {
    const first = waMessage(acc, "La impresora no imprime");
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, first, meta()));
    expect(r.action).toBe("created");
    const id = r.ticketId!;
    expect((await ticketRow(id)).classification?.suspectedSecurity).toBeUndefined();
    await db.transaction((tx) => tickets.fromWhatsapp(tx, waMessage(acc, "Me robaron la contraseña del correo", { conversationId: first.conversationId }), meta()));
    await db.transaction((tx) => tickets.fromWhatsapp(tx, waMessage(acc, "Creo que hackearon la cuenta", { conversationId: first.conversationId }), meta()));
    const t = await ticketRow(id);
    expect(t).toMatchObject({ kind: "incidente", priority: "alta" });
    expect(t.classification?.suspectedSecurity).toBe("robaron la contrasena");
    const updates = await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === id && p["change"] === "mensaje_cliente");
    expect(updates).toHaveLength(2);
    expect(updates.filter((p) => p["suspectedSecurity"] !== undefined).map((p) => p["suspectedSecurity"])).toEqual(["robaron la contrasena"]);
  });
});
