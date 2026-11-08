import type { INestApplication } from "@nestjs/common";
import { EventBus } from "@vijor/service-kit";
import { eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TicketsService } from "../src/application/tickets.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import {
  type MesaTestDb,
  type TestAccount,
  bootMesa,
  cleanup,
  cleanupLeftovers,
  meta,
  outboxEnvelopes,
  outboxPayloads,
  seedAccount,
  waMessage,
} from "./support.js";

/** §12.3 T1–T7: one queue and one numbering, WhatsApp → ticket and follow-ups, staff reply, resolution, adoption, filters, subjects. */
let app: INestApplication;
let db: MesaTestDb;
let tickets: TicketsService;
let acc: TestAccount;
const accounts: string[] = [];
const testStart = new Date();
const desk = { sub: "TEST-desk", name: "TEST Coordinadora", roles: ["coordinador" as const] };

const seq = (n: string) => Number(n.split("-")[2]);

async function ticket(id: string) {
  const t = await db.query.tickets.findFirst({ where: eq(schema.tickets.id, id) });
  if (!t) throw new Error(`ticket ${id} missing`);
  return t;
}

async function events(id: string) {
  return db.select().from(schema.ticketEvents).where(eq(schema.ticketEvents.ticketId, id));
}

beforeAll(async () => {
  ({ app, db } = await bootMesa());
  await cleanupLeftovers(db);
  tickets = app.get(TicketsService);
  acc = await seedAccount(app, db);
  accounts.push(acc.accountId);
});

afterAll(async () => {
  await cleanup(db, accounts, testStart);
  await app.close();
});

describe("tickets (§12.3)", () => {
  it("T1 a manual ticket and a WhatsApp ticket get consecutive TK numbers, carried by mesa.ticket.creado", async () => {
    const res = await request(app.getHttpServer()).post("/api/v1/tickets").send({ subject: "TEST manual T1", description: "TEST detalle" }).expect(201);
    expect(res.body.number).toMatch(/^TK-\d{4}-\d{4,}$/);
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, waMessage(acc, "TEST la impresora no imprime"), meta()));
    expect(r.action).toBe("created");
    const wa = await ticket(r.ticketId!);
    expect(seq(wa.number)).toBe(seq(res.body.number as string) + 1);
    const created = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === wa.id);
    expect(created[0]).toMatchObject({ number: wa.number, channel: "whatsapp", notifyCustomer: true });
    const manual = await outboxPayloads(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === res.body.id);
    expect(manual[0]).toMatchObject({ number: res.body.number, channel: "manual", notifyCustomer: false });
  });

  it("T2 WhatsApp → incidente/critica with the conversation ref; follow-ups append; duplicates, pre-cutover and races are handled", async () => {
    const first = waMessage(acc, "No tenemos internet en la oficina, nadie puede trabajar");
    const m = meta();
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, first, m));
    expect(r.action).toBe("created");
    const t = await ticket(r.ticketId!);
    expect(t).toMatchObject({
      channel: "whatsapp",
      kind: "incidente",
      priority: "critica",
      externalRef: `conversation:${first.conversationId}`,
      conversationId: first.conversationId,
      customerWhatsapp: acc.whatsapp,
      notifyCustomer: true,
      correlationId: m.correlationId,
      requesterName: acc.contactName,
    });
    const created = await outboxEnvelopes(db, "mesa.ticket.creado.v1", testStart, (p) => p["ticketId"] === t.id);
    expect(created[0]?.correlationId).toBe(m.correlationId);
    expect(created[0]?.payload).toMatchObject({ conversationId: first.conversationId, customerWhatsapp: acc.whatsapp, notifyCustomer: true });
    // notificaciones reads the greeting name and the out-of-hours note from these (F1.4)
    expect(t.slaClockStartsAt).not.toBeNull();
    expect(created[0]?.payload).toMatchObject({ requester: { name: acc.contactName }, slaClockStartsAt: t.slaClockStartsAt!.toISOString() });

    const second = waMessage(acc, "Ya reiniciamos el router y sigue igual", { conversationId: first.conversationId });
    const f = await db.transaction((tx) => tickets.fromWhatsapp(tx, second, meta()));
    expect(f).toEqual({ action: "followup", ticketId: t.id });
    const again = await db.transaction((tx) => tickets.fromWhatsapp(tx, second, meta()));
    expect(again.action).toBe("duplicate");
    const msgs = (await events(t.id)).filter((e) => e.kind === "mensaje" && e.direction === "in");
    expect(msgs).toHaveLength(2);
    const updated = await outboxEnvelopes(
      db,
      "mesa.ticket.actualizado.v1",
      testStart,
      (p) => p["ticketId"] === t.id && p["change"] === "mensaje_cliente",
    );
    expect(updated).toHaveLength(1);
    expect(updated[0]?.correlationId).toBe(m.correlationId); // C3: events about a ticket carry its correlation id
    expect(typeof updated[0]?.payload["ackCustomer"]).toBe("boolean");
    expect(typeof updated[0]?.payload["withinBusinessHours"]).toBe("boolean");
    const followUp = (await events(t.id)).find((e) => e.dedupeKey === `wa:${second.messageId}`);
    expect(followUp).toBeDefined();
    expect(updated[0]?.payload["eventRef"]).toBe(followUp!.id); // dedupe key of ticket_mensaje_agregado

    const old = waMessage(acc, "TEST mensaje viejo", { receivedAt: new Date(0).toISOString() });
    expect((await db.transaction((tx) => tickets.fromWhatsapp(tx, old, meta()))).action).toBe("skipped");
    expect(await db.query.tickets.findFirst({ where: eq(schema.tickets.conversationId, old.conversationId) })).toBeUndefined();

    const conversationId = uuidv7();
    const [a, b] = await Promise.all([
      db.transaction((tx) => tickets.fromWhatsapp(tx, waMessage(acc, "TEST primero", { conversationId }), meta())),
      db.transaction((tx) => tickets.fromWhatsapp(tx, waMessage(acc, "TEST segundo", { conversationId }), meta())),
    ]);
    expect([a.action, b.action].sort()).toEqual(["created", "followup"]);
    expect(a.ticketId).toBe(b.ticketId);
    const raced = await db.select().from(schema.tickets).where(eq(schema.tickets.conversationId, conversationId));
    expect(raced).toHaveLength(1);
  });

  it("T3 a staff reply sets the first response and publishes the reply; T4 resolution, thanks-only and a new number", async () => {
    const first = waMessage(acc, "TEST no funciona el correo");
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, first, meta()));
    const id = r.ticketId!;
    const reply = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${id}/events`)
      .send({ kind: "mensaje", body: "Hola, Ana: ya lo estamos revisando." })
      .expect(201);
    expect(reply.body).toMatchObject({ kind: "mensaje", direction: "out", authorKind: "staff" });
    expect((await ticket(id)).firstResponseAt).not.toBeNull();
    const respuesta = await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === id && p["change"] === "respuesta");
    expect(respuesta[0]).toMatchObject({ replyText: "Hola, Ana: ya lo estamos revisando.", eventRef: reply.body.id, customerWhatsapp: acc.whatsapp });

    const resolved = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${id}/resolve`)
      .send({ resolutionCode: "resuelto_remoto", note: "TEST nota interna", customerSummary: "Cambiamos la clave del correo." })
      .expect(200);
    expect(resolved.body).toMatchObject({ status: "resuelto", customerSummary: "Cambiamos la clave del correo.", resolutionNote: "TEST nota interna" });
    const res = await outboxPayloads(db, "mesa.ticket.resuelto.v1", testStart, (p) => p["ticketId"] === id);
    expect(res[0]).toMatchObject({ customerSummary: "Cambiamos la clave del correo.", notifyCustomer: true, slaOk: true });
    expect(JSON.stringify(res[0])).not.toContain("TEST nota interna"); // N33: the internal note never leaves mesa
    const twice = await request(app.getHttpServer()).post(`/api/v1/tickets/${id}/resolve`).send({ resolutionCode: "resuelto_remoto" }).expect(409);
    expect(twice.body.errors[0].code).toBe("already_done");
    // the ERP shows timeline bodies word for word: Spanish wording, the machine code only in data
    const resolution = (await events(id)).find((e) => e.kind === "estado" && e.data["to"] === "resuelto");
    expect(resolution).toMatchObject({ body: "Resolución: resuelto de forma remota", data: { resolutionCode: "resuelto_remoto" } });

    const thanks = await db.transaction((tx) =>
      tickets.fromWhatsapp(tx, waMessage(acc, "Muchas gracias!", { conversationId: first.conversationId }), meta()),
    );
    expect(thanks).toEqual({ action: "thanks", ticketId: id });
    expect((await ticket(id)).status).toBe("resuelto");
    const next = await db.transaction((tx) =>
      tickets.fromWhatsapp(tx, waMessage(acc, "TEST otra vez sin correo", { conversationId: first.conversationId }), meta()),
    );
    expect(next.action).toBe("created");
    expect(next.ticketId).not.toBe(id);
    expect(seq((await ticket(next.ticketId!)).number)).toBeGreaterThan(seq((await ticket(id)).number));

    // F1.9 with no JSON body at all ({note?} is optional): validated as {}
    const closed = await request(app.getHttpServer()).post(`/api/v1/tickets/${id}/close`).expect(200);
    expect(closed.body).toMatchObject({ id, status: "cerrado" });
  });

  it("T5 a manual ticket whose WhatsApp matches adopts the conversation (N41) without a second acknowledgement (N17); a 7-digit landline matches its 507 id (N24)", async () => {
    // "Avisar al cliente": notificaciones sends ticket_abierto, which is the acknowledgement of the next 4 h
    const manual = await db.transaction((tx) =>
      tickets.createManual(tx, { channel: "manual", subject: "TEST llamada del cliente", accountId: acc.accountId, requester: { phone: acc.whatsapp }, notifyCustomer: true }, desk),
    );
    expect(manual.notifyCustomer).toBe(true);
    const msg = waMessage(acc, "TEST les escribo por lo que hablamos");
    const r = await db.transaction((tx) => tickets.fromWhatsapp(tx, msg, meta()));
    expect(r).toEqual({ action: "adopted", ticketId: manual.id });
    expect(await ticket(manual.id)).toMatchObject({ conversationId: msg.conversationId, externalRef: `conversation:${msg.conversationId}` });
    const appended = (await events(manual.id)).filter((e) => e.kind === "mensaje" && e.direction === "in");
    expect(appended).toHaveLength(1);
    const adopted = await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === manual.id && p["change"] === "mensaje_cliente");
    expect(adopted).toHaveLength(1);
    expect(adopted[0]).toMatchObject({ ackCustomer: false, notifyCustomer: true, conversationId: msg.conversationId });

    // N24: a landline typed with 7 digits ("260-1234") is the WhatsApp id "507" + those digits, the number
    // notificaciones sends ticket_abierto to and the customer answers from.
    const landline = `2${String(Date.now()).slice(-6)}`;
    const fixed = await db.transaction((tx) =>
      tickets.createManual(
        tx,
        { channel: "manual", subject: "TEST llamada desde el fijo", accountId: acc.accountId, requester: { phone: `${landline.slice(0, 3)}-${landline.slice(3)}` }, notifyCustomer: true },
        desk,
      ),
    );
    expect(fixed.customerWhatsapp).toBe(landline);
    const fromLandline = waMessage(acc, "TEST les escribo desde el fijo", { from: `507${landline}` });
    expect(await db.transaction((tx) => tickets.fromWhatsapp(tx, fromLandline, meta()))).toEqual({ action: "adopted", ticketId: fixed.id });
    expect(await ticket(fixed.id)).toMatchObject({ conversationId: fromLandline.conversationId });
  });

  it("T6 filters, stats and a classification override", async () => {
    const created = await request(app.getHttpServer())
      .post("/api/v1/tickets")
      .send({ subject: "TEST el servidor no enciende", accountId: acc.accountId })
      .expect(201);
    expect(created.body).toMatchObject({ kind: "incidente", priority: "critica", classification: { auto: true } });
    const open = await request(app.getHttpServer()).get(`/api/v1/tickets?open=true&accountId=${acc.accountId}`).expect(200);
    expect(open.body.length).toBeGreaterThan(0);
    expect(open.body.every((t: { status: string }) => !["resuelto", "cerrado"].includes(t.status))).toBe(true);
    const done = await request(app.getHttpServer()).get(`/api/v1/tickets?status=resuelto,cerrado&accountId=${acc.accountId}`).expect(200);
    expect(done.body.length).toBeGreaterThan(0);
    expect(done.body.every((t: { status: string }) => ["resuelto", "cerrado"].includes(t.status))).toBe(true);
    const wa = await request(app.getHttpServer()).get(`/api/v1/tickets?channel=whatsapp&accountId=${acc.accountId}`).expect(200);
    expect(wa.body.length).toBeGreaterThan(0);
    expect(wa.body.every((t: { channel: string }) => t.channel === "whatsapp")).toBe(true);
    const critical = await request(app.getHttpServer()).get(`/api/v1/tickets?priority=critica&accountId=${acc.accountId}`).expect(200);
    expect(critical.body.some((t: { id: string }) => t.id === created.body.id)).toBe(true);
    expect(critical.body.every((t: { priority: string }) => t.priority === "critica")).toBe(true);
    // the ERP's text filter "Número, asunto o cliente"
    const byNumber = await request(app.getHttpServer()).get(`/api/v1/tickets?q=${encodeURIComponent(created.body.number as string)}`).expect(200);
    expect(byNumber.body.map((t: { id: string }) => t.id)).toContain(created.body.id);
    const companyKey = acc.company.split(",")[0]!; // "TEST Mesa <stamp>": unique to this run's account
    const byCompany = await request(app.getHttpServer()).get(`/api/v1/tickets?q=${encodeURIComponent(companyKey.toLowerCase())}&limit=200`).expect(200);
    expect(byCompany.body.map((t: { id: string }) => t.id)).toContain(created.body.id);
    expect(byCompany.body.every((t: { accountId: string | null; subject: string }) => t.accountId === acc.accountId)).toBe(true);
    const bySubject = await request(app.getHttpServer()).get(`/api/v1/tickets?q=${encodeURIComponent("servidor no enciende")}&accountId=${acc.accountId}`).expect(200);
    expect(bySubject.body.map((t: { id: string }) => t.id)).toContain(created.body.id);
    await request(app.getHttpServer()).get("/api/v1/tickets?status=").expect(400);
    await request(app.getHttpServer()).get("/api/v1/tickets?accountId=").expect(400);
    const stats = await request(app.getHttpServer()).get("/api/v1/stats/helpdesk").expect(200);
    expect(stats.body.open).toBeGreaterThan(0);
    const patched = await request(app.getHttpServer()).patch(`/api/v1/tickets/${created.body.id}`).send({ kind: "solicitud", priority: "baja" }).expect(200);
    expect(patched.body).toMatchObject({ kind: "solicitud", priority: "baja", classification: { rule: "manual", auto: false } });
    const clas = await outboxPayloads(db, "mesa.ticket.actualizado.v1", testStart, (p) => p["ticketId"] === created.body.id && p["change"] === "clasificacion");
    expect(clas).toHaveLength(1);
    const corrected = (await events(created.body.id as string)).find((e) => e.kind === "sistema" && e.body?.startsWith("Clasificación corregida"));
    expect(corrected).toMatchObject({ body: "Clasificación corregida: solicitud · prioridad baja", data: { kind: "solicitud", priority: "baja" } });
  });

  it("T7 registers exactly the §3.1 subjects (C14)", () => {
    expect([...app.get(EventBus).subjects].sort()).toEqual(
      [
        "ventas.visita.solicitada.v1",
        "ventas.visita.cancelada.v1",
        // A1 (§5.4)
        "ventas.cotizacion.enviada.v1",
        "ventas.cotizacion.aceptada.v1",
        "ventas.visita_extra.rechazada.v1",
        "clientes.cuenta.creada.v1",
        "clientes.cuenta.actualizada.v1",
        "clientes.contrato.activado.v1",
        "clientes.contrato.por_vencer.v1",
        "clientes.contrato.renovado.v1",
        "clientes.contrato.cancelado.v1",
        // Phase 5 (D12)
        "clientes.microsoft.usuario_cambiado.v1",
        "notificaciones.whatsapp.recibido.v1",
        "monitoreo.alerta.critica.v1",
        "monitoreo.alerta.resuelta.v1",
        "monitoreo.respaldo.fallido.v1",
        "monitoreo.enlace.caido.v1",
        "monitoreo.enlace.recuperado.v1",
        "monitoreo.inventario.actualizado.v1",
      ].sort(),
    );
  });
});
