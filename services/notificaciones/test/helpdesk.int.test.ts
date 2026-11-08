import "reflect-metadata";
import { createHmac } from "node:crypto";

import { ForbiddenException, type INestApplication } from "@nestjs/common";
import {
  CuentaActualizada,
  EnlaceCaido,
  EnlaceRecuperado,
  IncidenteSeguridadAviso,
  MensajeEnviado,
  SECURITY_CONTACT_ROLE,
  SlaEscalado,
  SlaIncumplido,
  SondeoEstado,
  TicketActualizado,
  TicketCerrado,
  TicketCreado,
  TicketResuelto,
  VisitaConfirmada,
  VisitaSinCheckin,
  WhatsappRecibido,
} from "@vijor/events";
import { DB, type Database, ENV, EventBus, LOGGER, type Logger, OutboxWriter, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { type SQL, and, eq, gte, inArray, isNull, like, or, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { EventMeta } from "../src/application/event-meta.js";
import { HelpdeskNotifier } from "../src/application/helpdesk.notifier.js";
import { type NotifTx, NotifyService } from "../src/application/notify.service.js";
import { waId } from "../src/domain/templates.js";
import { WebhooksController } from "../src/http/webhooks.controller.js";
import { EmailAdapter, type NotificacionesEnv, WhatsappAdapter } from "../src/infrastructure/adapters.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT §12.3 H1–H8: the Phase-3 handlers of notificaciones, called inside db.transaction (consumers never run with
 * listen:false). The dev database is shared: data is TEST-prefixed and tracked by id, the outbox rows of the run are
 * marked published in afterAll (C10, N31: the running service is stopped while this runs).
 */
const INTERNAL_WA = "50769990000";
const INTERNAL_EMAIL = "soporte@vijor.test";

process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
process.env["NOTIF_INTERNAL_WHATSAPP"] = INTERNAL_WA;
process.env["NOTIF_INTERNAL_EMAIL"] = INTERNAL_EMAIL;
process.env["ERP_URL"] = "http://localhost:3101";
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const EXPECTED_SUBJECTS = [
  // Phase 2
  "ventas.lead.creado.v1",
  "ventas.lead.actualizado.v1",
  "mesa.visita.confirmada.v1",
  "ventas.visita.cancelada.v1",
  "ventas.cotizacion.enviada.v1",
  "ventas.contrato.enviado.v1",
  "ventas.firma.otp_generado.v1",
  "clientes.cuenta.creada.v1",
  // Phase 3 (CONTRACT §3.1)
  "mesa.ticket.creado.v1",
  "mesa.ticket.actualizado.v1",
  "mesa.ticket.resuelto.v1",
  "mesa.ticket.cerrado.v1",
  "mesa.sla.escalado.v1",
  "mesa.sla.incumplido.v1",
  "mesa.visita.sin_checkin.v1",
  "clientes.cuenta.actualizada.v1",
  "monitoreo.enlace.caido.v1",
  "monitoreo.enlace.recuperado.v1",
  "monitoreo.sondeo.estado.v1",
  // A1 (CONTRACT A1 §5.6)
  "ventas.contrato.firmado.v1",
  "clientes.contrato.por_vencer.v1",
  "mesa.incidente_seguridad.aviso.v1",
  "mesa.visita_extra.anulada.v1",
  // Phase 4 (CONTRACT §3.4, durable notificaciones-on-facturacion; pago.registrado is not consumed)
  "facturacion.factura.emitida.v1",
  "facturacion.factura.pagada.v1",
  "facturacion.cobro.fallido.v1",
  "facturacion.factura.vencida.v1",
  "facturacion.cuenta.suspendida.v1",
  "facturacion.cuenta.reactivada.v1",
  "facturacion.nota_credito.emitida.v1",
  "facturacion.medio_pago.solicitado.v1",
  "facturacion.documento_fiscal.rechazado.v1",
  "facturacion.reembolso.procesado.v1",
  // Phase 5 (CONTRACT §11.3, durable notificaciones-on-reportes)
  "reportes.reporte_mensual.generado.v1",
  "reportes.reporte_mensual.fallido.v1",
  // Phase 6 (CONTRACT §3.7, durables notificaciones-on-mercadeo and notificaciones-on-contabilidad)
  "mercadeo.mensaje.solicitado.v1",
  "mercadeo.consentimiento.cambiado.v1",
  "contabilidad.asiento.pendiente.v1",
  "contabilidad.periodo.cerrado.v1",
  "contabilidad.periodo.reabierto.v1",
];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const testStart = new Date();
const RUN = String(Date.now()).slice(-6);

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
let helpdesk: HelpdeskNotifier;
let env: NotificacionesEnv;

// everything this file writes, for the assertions and the cleanup
const accounts: string[] = [];
const tickets: string[] = [];
const visits: string[] = [];
const phones: string[] = [];
const emails: string[] = [];
const dedupeKeys: string[] = [];
const taken = new Set<string>(["61124242", "69990000", "69990001"]);

/** A Panamá mobile typed the local way ("6xxxxxxx"), unique in the run; its last 8 digits match no shared dev phone. */
function testPhone(): string {
  for (;;) {
    const local = `6${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
    if (!taken.has(local)) {
      taken.add(local);
      phones.push(waId(local));
      return local;
    }
  }
}

/** A Panamá landline typed the local way ("2xx-xxxx", 7 digits), unique in the run; its WhatsApp id is "507" + the 7 digits. */
function testLandline(): string {
  for (;;) {
    const local = `2${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;
    if (!taken.has(local)) {
      taken.add(local);
      phones.push(waId(local));
      return `${local.slice(0, 3)}-${local.slice(3)}`;
    }
  }
}

const meta = (occurredAt = new Date().toISOString()): EventMeta => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt });
const inTx = <T>(fn: (t: NotifTx) => Promise<T>): Promise<T> => notify.inTransaction(fn);
const byTicket = (ticketId: string): SQL => sql`${schema.messages.correlation}->>'ticketId' = ${ticketId}`;
const byVisit = (visitId: string): SQL => sql`${schema.messages.correlation}->>'visitId' = ${visitId}`;

function rowsFor(ticketId: string, templateCode?: string) {
  return db
    .select()
    .from(schema.messages)
    .where(and(byTicket(ticketId), ...(templateCode ? [eq(schema.messages.templateCode, templateCode)] : [])));
}

function conversation(wa: string) {
  return db.query.conversations.findFirst({ where: and(eq(schema.conversations.channel, "whatsapp"), eq(schema.conversations.waId, wa)) });
}

/** Every message this file wrote (undefined when it wrote nothing: never delete without a condition). */
function ours(): SQL | undefined {
  return or(
    ...tickets.map(byTicket),
    ...visits.map(byVisit),
    ...(dedupeKeys.length > 0 ? [inArray(schema.messages.dedupeKey, dedupeKeys)] : []),
    ...(phones.length > 0 ? [inArray(schema.messages.toAddr, phones), inArray(schema.messages.fromAddr, phones)] : []),
    ...(emails.length > 0 ? [inArray(schema.messages.toAddr, emails)] : []),
  );
}

async function seedAccount(company: string, whatsapp: string, contacts: { name: string; phone?: string }[]): Promise<string> {
  const accountId = uuidv7();
  accounts.push(accountId);
  await inTx((t) => notify.upsertAccountRm(t, { accountId, company, whatsapp, contacts }));
  return accountId;
}

function ticketCreated(over: Record<string, unknown>) {
  return TicketCreado.payload.parse({
    ticketId: uuidv7(),
    number: "TK-2026-9001",
    channel: "whatsapp",
    kind: "incidente",
    priority: "critica",
    status: "nuevo",
    subject: "TEST No tenemos internet en la oficina",
    openedAt: new Date().toISOString(),
    slaExempt: false,
    notifyCustomer: true,
    ...over,
  });
}

beforeAll(async () => {
  const baseEnv = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: baseEnv, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
  helpdesk = app.get(HelpdeskNotifier);
  env = app.get<NotificacionesEnv>(ENV);
});

afterAll(async () => {
  if (db) {
    const mine = ours();
    if (mine) await db.delete(schema.messages).where(mine);
    // the carrier-claim fallback linked the internal mailbox thread to a TEST account: unlink it
    if (accounts.length > 0) await db.update(schema.conversations).set({ accountId: null }).where(inArray(schema.conversations.accountId, accounts));
    const addrs = [...phones, ...emails];
    if (addrs.length > 0) await db.delete(schema.conversations).where(inArray(schema.conversations.waId, addrs));
    if (accounts.length > 0) await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accounts));
    await db.delete(schema.webhookInbox).where(and(eq(schema.webhookInbox.source, "whatsapp"), like(schema.webhookInbox.externalId, "TEST-wamid-%")));
    // C10: nothing this run wrote may reach NATS when the service starts again
    await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  }
  await app?.close();
});

describe("helpdesk notifications (CONTRACT §8, §12.3)", () => {
  /** The WhatsApp ticket of H1–H3 and H5–H6. */
  const h = { accountId: "", company: "", local: "", wa: "", ticketId: "", conversationId: "" };

  it("C14: one handler per subject, the eight Phase-2 subjects plus the Phase-3, the four A1 and the ten Phase-4 ones", () => {
    expect([...app.get(EventBus).subjects].sort()).toEqual([...EXPECTED_SUBJECTS].sort());
  });

  it("H1 onTicketCreated → ticket_abierto with the number and correlation.ticketId, open_ticket_id set; a redelivery adds nothing; notifyCustomer false → nothing", async () => {
    h.local = testPhone();
    h.wa = waId(h.local);
    h.company = `TEST Helpdesk ${RUN}, S.A.`;
    h.accountId = await seedAccount(h.company, h.local, [{ name: "Ana Prueba", phone: `+${h.wa}` }]);
    await inTx((t) => notify.inbound(t, { messageId: `TEST-wamid-${uuidv7()}`, from: h.wa, profileName: "Ana", text: "No tenemos internet en la oficina", timestamp: new Date() }));
    const conv = await conversation(h.wa);
    expect(conv?.accountId).toBe(h.accountId);
    h.conversationId = conv?.id ?? "";

    const p = ticketCreated({ accountId: h.accountId, conversationId: h.conversationId, customerWhatsapp: h.wa, requester: { name: "Ana Prueba" } });
    h.ticketId = p.ticketId;
    tickets.push(p.ticketId);
    await inTx((t) => helpdesk.onTicketCreated(t, p, meta()));
    const rows = await rowsFor(p.ticketId, "ticket_abierto");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "whatsapp", toAddr: h.wa, status: "queued", dedupeKey: `ticket_abierto:${p.ticketId}`, correlation: { ticketId: p.ticketId, accountId: h.accountId } });
    expect(rows[0]?.body).toBe("Hola, Ana Prueba: recibimos tu solicitud. Tu número de ticket es TK-2026-9001. Si quieres agregar algo, escríbelo en este mismo chat: todo queda en tu ticket.");
    expect((await conversation(h.wa))?.openTicketId).toBe(p.ticketId);

    await inTx((t) => helpdesk.onTicketCreated(t, p, meta()));
    expect(await rowsFor(p.ticketId, "ticket_abierto")).toHaveLength(1);

    // out of hours: the note says when we answer; no requester → the account's first contact
    const late = ticketCreated({ accountId: h.accountId, customerWhatsapp: h.wa, number: "TK-2026-9002", openedAt: "2026-11-12T23:30:00.000Z", slaClockStartsAt: "2026-11-13T13:00:00.000Z" });
    tickets.push(late.ticketId);
    await inTx((t) => helpdesk.onTicketCreated(t, late, meta()));
    const [lateRow] = await rowsFor(late.ticketId, "ticket_abierto");
    expect(lateRow?.body).toBe(
      "Hola, Ana Prueba: recibimos tu solicitud. Tu número de ticket es TK-2026-9002. Escribiste fuera de nuestro horario: te respondemos desde el viernes, 13 de noviembre a las 8:00 a. m. Si quieres agregar algo, escríbelo en este mismo chat: todo queda en tu ticket.",
    );

    const quiet = ticketCreated({ accountId: h.accountId, customerWhatsapp: h.wa, number: "TK-2026-9003", channel: "rmm", kind: "alerta_rmm", notifyCustomer: false });
    tickets.push(quiet.ticketId);
    await inTx((t) => helpdesk.onTicketCreated(t, quiet, meta()));
    expect(await rowsFor(quiet.ticketId)).toHaveLength(0);
  });

  it("H2 onTicketUpdated: respuesta → ticket_respuesta; mensaje_cliente with ackCustomer → ticket_mensaje_agregado; otherwise nothing", async () => {
    const base = {
      ticketId: h.ticketId,
      number: "TK-2026-9001",
      accountId: h.accountId,
      conversationId: h.conversationId,
      customerWhatsapp: h.wa,
      notifyCustomer: true,
      status: "en_proceso",
      kind: "incidente",
      priority: "critica",
      slaPaused: false,
      at: new Date().toISOString(),
    };
    const replyRef = uuidv7();
    const reply = TicketActualizado.payload.parse({ ...base, change: "respuesta", eventRef: replyRef, replyText: "Hola, Ana: ya estamos revisando tu enlace de forma remota.", replyAuthor: "Carla Soporte", firstResponseAt: base.at });
    await inTx((t) => helpdesk.onTicketUpdated(t, reply, meta()));
    await inTx((t) => helpdesk.onTicketUpdated(t, reply, meta()));
    const replies = await rowsFor(h.ticketId, "ticket_respuesta");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ toAddr: h.wa, dedupeKey: `ticket_respuesta:${replyRef}`, correlation: { ticketId: h.ticketId, accountId: h.accountId } });
    expect(replies[0]?.body).toBe("Hola, Ana: ya estamos revisando tu enlace de forma remota.\n\n— Carla Soporte, Vijor Networks · ticket TK-2026-9001");

    const ackRef = uuidv7();
    await inTx((t) => helpdesk.onTicketUpdated(t, TicketActualizado.payload.parse({ ...base, change: "mensaje_cliente", eventRef: ackRef, ackCustomer: true, withinBusinessHours: false }), meta()));
    const acks = await rowsFor(h.ticketId, "ticket_mensaje_agregado");
    expect(acks).toHaveLength(1);
    expect(acks[0]?.dedupeKey).toBe(`ticket_mensaje_agregado:${ackRef}`);
    expect(acks[0]?.body).toBe("Agregamos tu mensaje a tu ticket TK-2026-9001. Te respondemos en horario hábil (lunes a viernes de 8:00 a. m. a 6:00 p. m.; sábados de 8:00 a. m. a 12:00 m., solo remoto).");

    // the 4-hour rule said no, or a plain status change → nothing
    await inTx((t) => helpdesk.onTicketUpdated(t, TicketActualizado.payload.parse({ ...base, change: "mensaje_cliente", eventRef: uuidv7(), ackCustomer: false, withinBusinessHours: true }), meta()));
    await inTx((t) => helpdesk.onTicketUpdated(t, TicketActualizado.payload.parse({ ...base, change: "estado", previousStatus: "nuevo" }), meta()));
    expect((await rowsFor(h.ticketId)).map((m) => m.templateCode).sort()).toEqual(["ticket_abierto", "ticket_mensaje_agregado", "ticket_respuesta"]);
    expect((await conversation(h.wa))?.openTicketId).toBe(h.ticketId);
  });

  it("H3 onTicketResolved → ticket_resuelto with the customer summary only, open_ticket_id null; close is idempotent", async () => {
    const resolved = TicketResuelto.payload.parse({
      ticketId: h.ticketId,
      number: "TK-2026-9001",
      accountId: h.accountId,
      conversationId: h.conversationId,
      customerWhatsapp: h.wa,
      requesterName: "Ana Prueba",
      channel: "whatsapp",
      kind: "incidente",
      priority: "critica",
      openedAt: testStart.toISOString(),
      resolvedAt: new Date().toISOString(),
      resolvedBy: "Carla Soporte",
      resolutionCode: "resuelto_remoto",
      customerSummary: "Cambiamos el cable del router y el enlace quedó estable.",
      slaExempt: false,
      slaOk: true,
      breached: { respuesta: false, sitio: false },
      notifyCustomer: true,
    });
    // another ticket's resolution leaves this thread bound
    await inTx((t) => helpdesk.onTicketResolved(t, { ...resolved, ticketId: uuidv7(), notifyCustomer: false }, meta()));
    expect((await conversation(h.wa))?.openTicketId).toBe(h.ticketId);

    await inTx((t) => helpdesk.onTicketResolved(t, resolved, meta()));
    await inTx((t) => helpdesk.onTicketResolved(t, resolved, meta()));
    const rows = await rowsFor(h.ticketId, "ticket_resuelto");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ dedupeKey: `ticket_resuelto:${h.ticketId}:${resolved.resolvedAt}`, correlation: { ticketId: h.ticketId, accountId: h.accountId } });
    expect(rows[0]?.body).toBe(
      "Listo, Ana Prueba: dimos por resuelto tu ticket TK-2026-9001.\nResumen: Cambiamos el cable del router y el enlace quedó estable.\nSi algo sigue fallando, escríbenos por aquí y te ayudamos.",
    );
    expect((await conversation(h.wa))?.openTicketId).toBeNull();

    const closed = TicketCerrado.payload.parse({ ticketId: h.ticketId, number: "TK-2026-9001", accountId: h.accountId, conversationId: h.conversationId, closedAt: new Date().toISOString(), closedBy: "Carla Soporte" });
    await inTx((t) => helpdesk.onTicketClosed(t, closed, meta()));
    expect((await conversation(h.wa))?.openTicketId).toBeNull();
    expect(await rowsFor(h.ticketId)).toHaveLength(4);
  });

  it("H4 escalation 60 → internal WhatsApp only, 90 → WhatsApp + email, breach and missing check-in → both; {ticketId} without accountId; unset recipients skip", async () => {
    const ticketId = uuidv7();
    tickets.push(ticketId);
    const dueAt = "2026-11-12T17:00:00.000Z";
    const escalation = (level: number, escalatedTo: "coordinador" | "admin") =>
      SlaEscalado.payload.parse({ ticketId, number: "TK-2026-9004", accountId: h.accountId, level, escalatedTo, priority: "critica", subject: "TEST No tenemos internet", dueAt, elapsedBusinessMin: level, firedAt: new Date().toISOString(), simulated: true });

    await inTx((t) => helpdesk.onEscalated(t, escalation(60, "coordinador"), meta()));
    const first = await rowsFor(ticketId, "ticket_escalado");
    expect(first.map((r) => `${r.channel}:${r.toAddr}`)).toEqual([`whatsapp:${INTERNAL_WA}`]);
    expect(first[0]?.correlation).toEqual({ ticketId });
    expect(first[0]?.body).toBe(
      `Atención: el ticket TK-2026-9004 de ${h.company} (prioridad crítica) lleva 60 minutos hábiles sin respuesta (nivel 60). La respuesta vence el jueves, 12 de noviembre a las 12:00 p. m. Asunto: TEST No tenemos internet. Responsable: sin asignar. http://localhost:3101/tickets/${ticketId}`,
    );

    await inTx((t) => helpdesk.onEscalated(t, escalation(90, "admin"), meta()));
    const levels = await rowsFor(ticketId, "ticket_escalado");
    expect(levels.map((r) => r.dedupeKey).sort()).toEqual([`ticket_escalado:${ticketId}:60:whatsapp`, `ticket_escalado:${ticketId}:90:email`, `ticket_escalado:${ticketId}:90:whatsapp`]);
    expect(levels.find((r) => r.channel === "email")).toMatchObject({ toAddr: INTERNAL_EMAIL, subject: "Ticket TK-2026-9004 sin respuesta: nivel 90" });

    const breach = SlaIncumplido.payload.parse({
      ticketId,
      number: "TK-2026-9004",
      accountId: h.accountId,
      contractId: uuidv7(),
      kind: "respuesta",
      dueAt,
      breachedAt: "2026-11-12T17:01:00.000Z",
      period: "2026-11",
      channel: "whatsapp",
      ticketKind: "incidente",
      priority: "critica",
      subject: "TEST No tenemos internet",
      simulated: true,
    });
    await inTx((t) => helpdesk.onBreached(t, breach, meta()));
    const breaches = await rowsFor(ticketId, "sla_incumplido");
    expect(breaches.map((r) => r.channel).sort()).toEqual(["email", "whatsapp"]);
    expect(breaches.find((r) => r.channel === "email")?.subject).toBe("Incumplimiento de respuesta remota: ticket TK-2026-9004");

    // redelivered events write nothing new
    await inTx(async (t) => {
      await helpdesk.onEscalated(t, escalation(90, "admin"), meta());
      await helpdesk.onBreached(t, breach, meta());
    });
    const all = await rowsFor(ticketId);
    expect(all).toHaveLength(5);
    for (const r of all) expect(r.correlation).toEqual({ ticketId });

    const visitId = uuidv7();
    visits.push(visitId);
    const missing = VisitaSinCheckin.payload.parse({
      visitId,
      ticketId,
      ticketNumber: "TK-2026-9004",
      accountId: h.accountId,
      kind: "soporte",
      technicianId: uuidv7(),
      technicianName: "Técnico Vijor",
      expectedAt: "2026-11-13T13:00:00.000Z",
      detectedAt: "2026-11-13T13:16:00.000Z",
      graceMin: 15,
      address: "Calle 50, San Francisco",
      simulated: true,
    });
    await inTx((t) => helpdesk.onMissingCheckin(t, missing, meta()));
    const watch = await rowsFor(ticketId, "visita_sin_checkin");
    expect(watch.map((r) => r.channel).sort()).toEqual(["email", "whatsapp"]);
    for (const r of watch) expect(r.correlation).toEqual({ visitId, ticketId });
    expect(watch.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Atención: Técnico Vijor no ha marcado la llegada a la visita de ${h.company} en Calle 50, San Francisco, programada el viernes, 13 de noviembre a las 8:00 a. m. (tolerancia de 15 minutos). Ticket TK-2026-9004. Llama al técnico y avisa al cliente si hay retraso.`,
    );
    expect(watch.find((r) => r.channel === "email")?.subject).toBe(`Visita sin llegada marcada: ${h.company}`);

    // NOTIF_INTERNAL_* unset → that channel is skipped with a warn, no row
    const bare = new HelpdeskNotifier(notify, { ...env, NOTIF_INTERNAL_WHATSAPP: undefined, NOTIF_INTERNAL_EMAIL: undefined }, app.get<Logger>(LOGGER));
    const other = uuidv7();
    tickets.push(other);
    await inTx(async (t) => {
      await bare.onEscalated(t, SlaEscalado.payload.parse({ ...escalation(90, "admin"), ticketId: other }), meta());
      await bare.onBreached(t, { ...breach, ticketId: other }, meta());
    });
    expect(await rowsFor(other)).toHaveLength(0);
  });

  it("H5 an account visit → visita_soporte_confirmada / visita_preventiva_agendada; an unknown account → nothing", async () => {
    const base = { at: "2026-11-13T13:00:00.000Z", durationMin: 120, technicianId: uuidv7(), technicianName: "Técnico Vijor", address: "Calle 50, San Francisco" };
    const visitId = uuidv7();
    const ticketId = uuidv7();
    visits.push(visitId);
    tickets.push(ticketId);
    const support = VisitaConfirmada.payload.parse({ ...base, visitId, ticketId, accountId: h.accountId, kind: "soporte", ticketNumber: "TK-2026-9001", siteName: "Sede principal", customerWhatsapp: h.wa, contactName: "Ana Prueba", billableExtra: false });
    await inTx((t) => helpdesk.onVisitConfirmedForAccount(t, support, meta()));
    await inTx((t) => helpdesk.onVisitConfirmedForAccount(t, support, meta()));
    const supportRows = await rowsFor(ticketId, "visita_soporte_confirmada");
    expect(supportRows).toHaveLength(1);
    expect(supportRows[0]).toMatchObject({ toAddr: h.wa, dedupeKey: `visita_confirmada:${visitId}`, correlation: { visitId, accountId: h.accountId, ticketId } });
    expect(supportRows[0]?.body).toBe(
      "Listo, Ana Prueba: agendamos la visita de soporte de tu ticket TK-2026-9001 para el viernes, 13 de noviembre, de 8:00 a. m. a 10:00 a. m., en Calle 50, San Francisco. Te visitará Técnico Vijor. Si necesitas cambiarla, respóndenos por aquí.",
    );

    // preventive: no customer number in the event → the account WhatsApp (normalized with 507)
    const pVisit = uuidv7();
    const pTicket = uuidv7();
    visits.push(pVisit);
    tickets.push(pTicket);
    await inTx((t) => helpdesk.onVisitConfirmedForAccount(t, VisitaConfirmada.payload.parse({ ...base, visitId: pVisit, ticketId: pTicket, accountId: h.accountId, kind: "preventiva" }), meta()));
    const [preventive] = await rowsFor(pTicket, "visita_preventiva_agendada");
    expect(preventive).toMatchObject({ toAddr: h.wa, dedupeKey: `visita_confirmada:${pVisit}`, correlation: { visitId: pVisit, accountId: h.accountId, ticketId: pTicket } });
    expect(preventive?.body).toBe(
      "Hola, Ana Prueba: agendamos tu visita de mantenimiento preventivo del mes para el viernes, 13 de noviembre, de 8:00 a. m. a 10:00 a. m., en Calle 50, San Francisco. Te visitará Técnico Vijor. Si ese horario no te funciona, respóndenos por aquí y lo cambiamos.",
    );

    const ghostVisit = uuidv7();
    visits.push(ghostVisit);
    await inTx((t) => helpdesk.onVisitConfirmedForAccount(t, VisitaConfirmada.payload.parse({ ...base, visitId: ghostVisit, accountId: uuidv7(), kind: "soporte" }), meta()));
    expect(await db.select().from(schema.messages).where(byVisit(ghostVisit))).toHaveLength(0);
  });

  it("H6 onLinkDown → enlace_caido + reclamo_operador (carrier e-mail, else the internal mailbox with the prefix); reopened or pre-cutover → nothing; onLinkRecovered → enlace_recuperado; probe control → internal", async () => {
    const carrierEmail = `noc+${RUN}@operador.test`;
    emails.push(carrierEmail);
    const linkTicket = uuidv7();
    const incidentId = uuidv7();
    const monitorId = uuidv7();
    const siteId = uuidv7();
    tickets.push(linkTicket);
    const downAt = "2026-11-12T15:30:00.000Z";
    const down = (over: Record<string, unknown>) =>
      EnlaceCaido.payload.parse({
        ticketId: linkTicket,
        incidentId,
        monitorId,
        accountId: h.accountId,
        siteId,
        siteName: "Sede principal",
        siteAddress: "Calle 50, San Francisco",
        target: "http://127.0.0.1:9/",
        method: "http",
        downAt,
        detectedAt: "2026-11-12T15:32:00.000Z",
        consecutiveFailures: 3,
        reopened: false,
        carrier: { name: "Operador Demo", email: carrierEmail, circuitId: "CIR-1" },
        ...over,
      });

    await inTx((t) => helpdesk.onLinkDown(t, down({}), meta()));
    const notice = await rowsFor(linkTicket, "enlace_caido");
    expect(notice).toHaveLength(1);
    expect(notice[0]).toMatchObject({ toAddr: h.wa, dedupeKey: `enlace_caido:${incidentId}`, correlation: { ticketId: linkTicket, accountId: h.accountId } });
    expect(notice[0]?.body).toBe(
      "Hola, Ana Prueba: detectamos que el internet de Sede principal está caído desde el jueves, 12 de noviembre a las 10:30 a. m. Ya estamos trabajando en eso y reportamos la falla al operador. Te avisamos por aquí apenas vuelva.",
    );
    const [claim] = await rowsFor(linkTicket, "reclamo_operador");
    expect(claim).toMatchObject({
      channel: "email",
      toAddr: carrierEmail,
      dedupeKey: `reclamo_operador:${incidentId}`,
      subject: `Reclamo por caída del servicio · circuito CIR-1 · ${h.company}`,
      correlation: { ticketId: linkTicket, accountId: h.accountId },
    });
    expect(claim?.body).toContain("Buen día, equipo de soporte de Operador Demo:");
    // the company ends with "S.A.": one period, never "S.A.."
    expect(claim?.body).toContain(`Reportamos la caída del servicio de internet de nuestro cliente ${h.company}\n\n- Circuito: CIR-1\n`);
    expect(claim?.body).toContain("- Sede: Sede principal, Calle 50, San Francisco\n- Sin servicio desde el jueves, 12 de noviembre a las 10:30 a. m. (hora de Panamá)");
    expect(claim?.body).toContain("- Detectado por el monitoreo de Vijor Networks hacia http://127.0.0.1:9/");

    // a redelivery and a flap (reopened incident) write nothing new
    await inTx((t) => helpdesk.onLinkDown(t, down({}), meta()));
    await inTx((t) => helpdesk.onLinkDown(t, down({ reopened: true, detectedAt: new Date().toISOString() }), meta()));
    expect(await rowsFor(linkTicket)).toHaveLength(2);

    // no carrier e-mail → the internal mailbox with the prefix (N22)
    const fallbackTicket = uuidv7();
    tickets.push(fallbackTicket);
    await inTx((t) => helpdesk.onLinkDown(t, down({ ticketId: fallbackTicket, incidentId: uuidv7(), carrier: { name: "Operador Demo" }, siteAddress: undefined }), meta()));
    const [fallback] = await rowsFor(fallbackTicket, "reclamo_operador");
    expect(fallback).toMatchObject({ toAddr: INTERNAL_EMAIL, subject: `[Sin correo del operador] Reclamo por caída del servicio · circuito sin dato · ${h.company}` });
    expect(fallback?.body).toContain("- Sede: Sede principal, sin dato");

    // an event older than the cutover (N2) → nothing
    const oldTicket = uuidv7();
    tickets.push(oldTicket);
    await inTx((t) => helpdesk.onLinkDown(t, down({ ticketId: oldTicket, incidentId: uuidv7() }), meta("2020-01-01T00:00:00.000Z")));
    expect(await rowsFor(oldTicket)).toHaveLength(0);

    const up = EnlaceRecuperado.payload.parse({ ticketId: linkTicket, incidentId, monitorId, accountId: h.accountId, siteId, siteName: "Sede principal", target: "http://127.0.0.1:9/", downAt, upAt: "2026-11-12T16:35:00.000Z", downtimeMin: 65 });
    await inTx((t) => helpdesk.onLinkRecovered(t, up, meta()));
    // the second recovery after a flap deduplicates on the incident
    await inTx((t) => helpdesk.onLinkRecovered(t, { ...up, upAt: "2026-11-12T17:10:00.000Z", downtimeMin: 100 }, meta()));
    const back = await rowsFor(linkTicket, "enlace_recuperado");
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ toAddr: h.wa, dedupeKey: `enlace_recuperado:${incidentId}`, correlation: { ticketId: linkTicket, accountId: h.accountId } });
    expect(back[0]?.body).toBe(
      "Buenas noticias, Ana Prueba: el internet de Sede principal volvió a funcionar el jueves, 12 de noviembre a las 11:35 a. m. Estuvo caído 1 h 5 min. Si notas algo raro, escríbenos por aquí.",
    );

    // probe control target blind (N20): internal WhatsApp + email, correlation {}
    const since = new Date(Date.now() - 12 * 60_000).toISOString();
    for (const c of ["whatsapp", "email"]) dedupeKeys.push(`monitoreo_sin_control:${since}:${c}`, `monitoreo_control_restablecido:${since}:${c}`);
    await inTx((t) => helpdesk.onControlState(t, SondeoEstado.payload.parse({ ok: false, since, controlTarget: "https://dns.google", failedRuns: 5 }), meta()));
    await inTx((t) => helpdesk.onControlState(t, SondeoEstado.payload.parse({ ok: true, since, controlTarget: "https://dns.google", failedRuns: 0, blindMinutes: 12 }), meta()));
    const control = await db.select().from(schema.messages).where(inArray(schema.messages.dedupeKey, dedupeKeys));
    expect(control).toHaveLength(4);
    for (const r of control) {
      expect(r.correlation).toEqual({});
      expect([INTERNAL_WA, INTERNAL_EMAIL]).toContain(r.toAddr);
    }
    expect(control.find((r) => r.templateCode === "monitoreo_sin_control" && r.channel === "whatsapp")?.body).toContain("no logra verificar su destino de control (https://dns.google) desde el");
    expect(control.find((r) => r.templateCode === "monitoreo_control_restablecido" && r.channel === "whatsapp")?.body).toMatch(/\(estuvo sin control 12 min\)\.$/);
  });

  it("H7 tick() sends them through the simulated adapters and every mensaje.enviado row validates; a non-UUID correlation throws at queue()", async () => {
    const mine = ours();
    expect(mine).toBeDefined();
    const outbound = await db.select().from(schema.messages).where(and(eq(schema.messages.direction, "out"), mine));
    expect(outbound.length).toBeGreaterThanOrEqual(23);
    const ids = outbound.map((m) => m.id);
    for (let pass = 0; pass < 10; pass++) {
      await notify.tick();
      const left = await db.select({ id: schema.messages.id }).from(schema.messages).where(and(inArray(schema.messages.id, ids), eq(schema.messages.status, "queued")));
      if (left.length === 0) break;
    }
    const after = await db.select().from(schema.messages).where(inArray(schema.messages.id, ids));
    const sentEvents = await db.select().from(outbox).where(and(eq(outbox.subject, MensajeEnviado.subject), gte(outbox.occurredAt, testStart)));
    const byMessage = new Map(sentEvents.map((r) => [(r.envelope as { payload: { messageId: string } }).payload.messageId, r.envelope]));
    for (const m of after) {
      expect(m.status, m.dedupeKey ?? m.id).toBe("sent");
      expect(m.providerId ?? "").toMatch(m.channel === "whatsapp" ? /^sim-wa-/ : /^sim-mail-/);
      const parsed = MensajeEnviado.safeParse(byMessage.get(m.id));
      expect(parsed.success, m.dedupeKey ?? m.id).toBe(true);
      if (parsed.success && m.templateCode && !m.templateCode.startsWith("monitoreo_")) expect(parsed.data.payload.correlation.ticketId ?? "").toMatch(UUID_RE);
    }

    await expect(
      inTx((t) => notify.queue(t, { channel: "whatsapp", to: h.wa, templateCode: "ticket_abierto", variables: { name: "Ana", number: "TK-2026-9001" }, correlation: { ticketId: "TK-2026-9001" } })),
    ).rejects.toThrow();
  });

  it("H8 GET /messages filters (ticket, account, template, direction; ?limit=8 still works), GET /status, and inbound matching: account WhatsApp first, newest row, a 7-digit contact landline (N24), then the conversation's account (trap #39, N41); a cancelled account stops matching and matches again once re-activated (trap #45)", async () => {
    const http = request(app.getHttpServer());
    const res = await http.get(`/api/v1/messages?ticketId=${h.ticketId}&limit=50`).expect(200);
    expect(res.body).toHaveLength(4);
    expect(res.body.every((m: { correlation: { ticketId?: string } }) => m.correlation.ticketId === h.ticketId)).toBe(true);
    expect(res.body.map((m: { dedupeKey: string | null }) => m.dedupeKey)).toContain(`ticket_abierto:${h.ticketId}`);
    expect((await http.get(`/api/v1/messages?ticketId=${h.ticketId}&templateCode=ticket_resuelto&direction=out`).expect(200)).body).toHaveLength(1);
    expect((await http.get(`/api/v1/messages?ticketId=${h.ticketId}&direction=in`).expect(200)).body).toHaveLength(0);
    expect((await http.get(`/api/v1/messages?accountId=${h.accountId}&limit=500`).expect(200)).body.length).toBeGreaterThanOrEqual(8);
    expect((await http.get("/api/v1/messages?limit=8").expect(200)).body.length).toBeLessThanOrEqual(8);
    await http.get("/api/v1/messages?ticketId=TK-2026-9001").expect(400);
    await http.get("/api/v1/messages?foo=1").expect(400);
    // Phase 6 (§5.4) added suppressions / accountantEmail / marketingReplyTo (asserted in test/marketing.int.test.ts)
    expect((await http.get("/api/v1/status").expect(200)).body).toMatchObject({ envName: "test", whatsappMode: "simulated", emailMode: "simulated", internalWhatsapp: true, internalEmail: true });

    const shared = testPhone();
    const both = testPhone();
    const known = testPhone();
    const gone = testPhone();
    const viaWhatsapp = await seedAccount(`TEST Match WhatsApp ${RUN}`, shared, []);
    await seedAccount(`TEST Match Contacto ${RUN}`, testPhone(), [{ name: "Luis Prueba", phone: shared }]); // newer, but only a contact
    const older = await seedAccount(`TEST Match Antigua ${RUN}`, both, []);
    const newer = await seedAccount(`TEST Match Reciente ${RUN}`, both, []);
    await db.update(schema.accountRm).set({ updatedAt: new Date(Date.now() - 3_600_000) }).where(inArray(schema.accountRm.accountId, [viaWhatsapp, older]));
    // a contact stored as a 7-digit landline: Meta writes from the "507" id that waId() itself sends to (N24)
    const landline = testLandline();
    const viaLandline = await seedAccount(`TEST Match Fijo ${RUN}`, testPhone(), [{ name: "Pedro Prueba", phone: landline }]);
    // an earlier customer-facing outbound of this account (a manual ticket's requester) linked the conversation
    const viaConversation = await seedAccount(`TEST Match Conversación ${RUN}`, testPhone(), []);
    const manualTicket = uuidv7();
    tickets.push(manualTicket);
    await inTx((t) => notify.queue(t, { channel: "whatsapp", to: known, templateCode: "ticket_abierto", variables: { name: "Rosa", number: "TK-2026-9005", hoursNote: "" }, correlation: { ticketId: manualTicket, accountId: viaConversation }, dedupeKey: `ticket_abierto:${manualTicket}` }));
    // an account cancelled by a clientes snapshot no longer matches (trap #45) and gets no welcome (trap #40)
    const cancelled = await seedAccount(`TEST Match Cancelada ${RUN}`, gone, [{ name: "Marta Prueba", phone: gone }]);
    const snapshot = CuentaActualizada.payload.parse({
      accountId: cancelled,
      company: `TEST Match Cancelada ${RUN}`,
      ruc: "155-1-2020",
      dv: "11",
      billingEmail: "cancelada@test.local",
      whatsapp: gone,
      status: "cancelado",
      contacts: [{ contactId: uuidv7(), name: "Marta Prueba", phone: gone, portalAccess: false }],
      sites: [],
      contracts: [],
      reason: "estado",
    });
    await inTx((t) => notify.applyAccountSnapshot(t, snapshot, meta()));
    const [row] = await db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, cancelled));
    expect(row?.status).toBe("cancelado");
    expect(await db.select().from(schema.messages).where(sql`${schema.messages.correlation}->>'accountId' = ${cancelled}`)).toHaveLength(0);

    const matched = async (from: string): Promise<string | undefined> => {
      const messageId = `TEST-wamid-${uuidv7()}`;
      await inTx((t) => notify.inbound(t, { messageId, from, text: "Hola, sigo sin internet", timestamp: new Date() }));
      const [ev] = await db.select().from(outbox).where(and(eq(outbox.subject, WhatsappRecibido.subject), sql`${outbox.envelope}->'payload'->>'messageId' = ${messageId}`));
      return (ev?.envelope as { payload: { matchedAccountId?: string } } | undefined)?.payload.matchedAccountId;
    };
    expect(await matched(waId(shared))).toBe(viaWhatsapp);
    expect(await matched(waId(both))).toBe(newer);
    expect(await matched(waId(known))).toBe(viaConversation);
    expect(await matched(waId(gone))).toBeUndefined();
    expect(await matched(waId(landline))).toBe(viaLandline);
    // re-signed: a contrato_nuevo snapshot puts the account back to activo, so it is a customer again; still no welcome (trap #40)
    await inTx((t) => notify.applyAccountSnapshot(t, CuentaActualizada.payload.parse({ ...snapshot, status: "activo", reason: "contrato_nuevo" }), meta()));
    const [revived] = await db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, cancelled));
    expect(revived?.status).toBe("activo");
    expect(await matched(waId(gone))).toBe(cancelled);
    expect(await db.select().from(schema.messages).where(and(eq(schema.messages.direction, "out"), sql`${schema.messages.correlation}->>'accountId' = ${cancelled}`))).toHaveLength(0);
    // an 8-digit number from the dev simulator lands in the same conversation as the 507 one (N24)
    expect(await matched(shared)).toBe(viaWhatsapp);
    const threads = await db.select().from(schema.conversations).where(inArray(schema.conversations.waId, [shared, waId(shared)]));
    expect(threads.map((c) => c.waId)).toEqual([waId(shared)]);
  });

  it("H9 the boot warns when NOTIF_INTERNAL_WHATSAPP is a customer phone typed the local way (§5.3); the signed webhook answers 403 to a malformed signature, never 500", async () => {
    const clashing = await seedAccount(`TEST Choque interno ${RUN}`, testPhone(), [{ name: "Staff Prueba", phone: "6999-0000" }]);
    const warn = vi.fn();
    const log = { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger;
    const probe = new NotifyService(db, app.get(OutboxWriter), log, env, app.get(WhatsappAdapter), app.get(EmailAdapter));
    await probe.onModuleInit(); // ENV_NAME=test: seeds and checks, starts no dispatcher timer
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ accounts: expect.arrayContaining([clashing]) }), expect.stringContaining("NOTIF_INTERNAL_WHATSAPP"));

    // real-mode signature check (an app secret is set): NOTIFICACIONES-3
    const secret = "test-app-secret";
    const hooks = new WebhooksController(db, notify, { ...env, WHATSAPP_APP_SECRET: secret }, app.get<Logger>(LOGGER));
    const from = waId(testPhone());
    const raw = JSON.stringify({
      entry: [{ changes: [{ value: { messages: [{ id: `TEST-wamid-${uuidv7()}`, from, type: "text", timestamp: String(Math.floor(Date.now() / 1000)), text: { body: "Hola, mensaje firmado" } }] } }] }],
    });
    const req = (signature: string) => ({ rawBody: Buffer.from(raw), headers: { "x-hub-signature-256": signature } });
    await expect(hooks.receive(JSON.parse(raw), req(`sha256=${"z".repeat(64)}`))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(hooks.receive(JSON.parse(raw), req(`sha256=${"0".repeat(64)}`))).rejects.toBeInstanceOf(ForbiddenException);
    const signed = req(`sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`);
    expect(await hooks.receive(JSON.parse(raw), signed)).toEqual({ received: 1, statuses: 0 });
    // Meta redelivers: idempotent by its message id
    expect(await hooks.receive(JSON.parse(raw), signed)).toEqual({ received: 0, statuses: 0 });
  });
});

// ── Amendment A1 (CONTRACT A1 §5.6, §6.2 H9–H12) ─────────────────────────────

describe("A1 helpdesk notifications (CONTRACT A1 §5.6)", () => {
  const sec = { accountId: "", wa: "", billing: "", security: "", ticketId: "" };
  const KNOWN = new Date(Date.now() - 3_600_000).toISOString();
  const DEADLINE = new Date(Date.parse(KNOWN) + 72 * 3_600_000).toISOString();

  const notice = (over: Record<string, unknown>) =>
    IncidenteSeguridadAviso.payload.parse({
      ticketId: sec.ticketId,
      number: "TK-2026-9101",
      accountId: sec.accountId,
      stage: "confirmado",
      knownAt: KNOWN,
      deadlineAt: DEADLINE,
      hoursLeft: 71,
      personalData: "por_determinar",
      confirmedBy: "Coordinador Prueba",
      simulated: false,
      ...over,
    });

  it("A1-H9 onSecurityNotice: confirmado → customer WhatsApp + billing e-mail + security contact and the internal alert; reminders → customer only; 66 h / vencido → internal only; redelivery → nothing new; unset internal env → skipped with warn", async () => {
    const local = testPhone();
    sec.wa = waId(local);
    sec.billing = `factura+${RUN}@cliente.test`;
    sec.security = `seguridad+${RUN}@cliente.test`;
    emails.push(sec.billing, sec.security);
    sec.accountId = uuidv7();
    accounts.push(sec.accountId);
    await inTx((t) =>
      notify.upsertAccountRm(t, {
        accountId: sec.accountId,
        company: `TEST Seguridad ${RUN}, S.A.`,
        whatsapp: local,
        billingEmail: sec.billing,
        contacts: [
          { name: "Ana Prueba", role: "Gerente", phone: local },
          { name: "Luis Seguridad", role: SECURITY_CONTACT_ROLE, email: `Seguridad+${RUN}@Cliente.test` },
          { name: "Duplicado", role: SECURITY_CONTACT_ROLE, email: sec.billing.toUpperCase() },
          { name: "Contadora", role: "Contabilidad", email: `conta+${RUN}@cliente.test` },
        ],
      }),
    );
    sec.ticketId = uuidv7();
    tickets.push(sec.ticketId);

    await inTx((t) => helpdesk.onSecurityNotice(t, notice({}), meta()));
    const aviso = await rowsFor(sec.ticketId, "incidente_seguridad_aviso");
    expect(aviso.map((r) => `${r.channel}:${r.toAddr}`).sort()).toEqual([`email:${sec.billing}`, `email:${sec.security}`, `whatsapp:${sec.wa}`].sort());
    for (const r of aviso) {
      expect(r.correlation).toEqual({ ticketId: sec.ticketId, accountId: sec.accountId });
      expect(r.dedupeKey).toBe(`incidente_seguridad_aviso:${sec.ticketId}:${r.channel}:${r.toAddr}`);
    }
    const waBody = aviso.find((r) => r.channel === "whatsapp")?.body ?? "";
    expect(waBody).toContain("Hola, Ana Prueba: te avisamos de inmediato que detectamos un posible incidente de seguridad en los sistemas de TEST Seguridad");
    expect(waBody).toContain("(ticket TK-2026-9101)");
    expect(waBody).toContain("a las personas afectadas a más tardar el ");
    const mailBody = aviso.find((r) => r.toAddr === sec.security)?.body ?? "";
    expect(mailBody).toContain("- Qué pasó, hasta donde sabemos: Lo estamos investigando.");
    expect(mailBody).toContain("- ¿Hay datos personales afectados?: Aún no lo sabemos; te avisaremos");
    expect(aviso.find((r) => r.toAddr === sec.security)?.subject).toBe("Aviso de incidente de seguridad · ticket TK-2026-9101");
    const interno = await rowsFor(sec.ticketId, "incidente_seguridad_interno");
    expect(interno.map((r) => r.toAddr).sort()).toEqual([INTERNAL_EMAIL, INTERNAL_WA].sort());
    for (const r of interno) {
      expect(r.correlation).toEqual({ ticketId: sec.ticketId });
      expect(r.dedupeKey).toBe(`incidente_seguridad_interno:${sec.ticketId}:confirmado:${r.channel}`);
    }
    expect(interno.find((r) => r.channel === "whatsapp")?.body).toContain(": confirmado; ya avisamos al cliente. Plazo del cliente para informar a la ANTAI: el ");

    // redelivery of the same stage → no new rows
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({}), meta()));
    expect(await rowsFor(sec.ticketId)).toHaveLength(5);

    // reminders: customer only, once per stage
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({ stage: "recordatorio_24h", hoursLeft: 47 }), meta()));
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({ stage: "recordatorio_24h", hoursLeft: 47 }), meta()));
    const r24 = await rowsFor(sec.ticketId, "incidente_seguridad_recordatorio");
    expect(r24).toHaveLength(3);
    expect(r24.every((r) => r.dedupeKey?.startsWith(`incidente_seguridad_recordatorio:${sec.ticketId}:recordatorio_24h:`))).toBe(true);
    expect(r24.find((r) => r.channel === "whatsapp")?.body).toContain("(quedan unas 47 horas)");
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({ stage: "recordatorio_48h", hoursLeft: 23 }), meta()));
    expect(await rowsFor(sec.ticketId, "incidente_seguridad_recordatorio")).toHaveLength(6);
    expect(await rowsFor(sec.ticketId, "incidente_seguridad_interno")).toHaveLength(2);

    // 66 h and vencido: internal only
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({ stage: "alerta_66h", hoursLeft: 6 }), meta()));
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({ stage: "vencido", hoursLeft: 0 }), meta()));
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({ stage: "vencido", hoursLeft: 0 }), meta()));
    const internalAll = await rowsFor(sec.ticketId, "incidente_seguridad_interno");
    expect(internalAll).toHaveLength(6);
    expect(internalAll.find((r) => r.dedupeKey === `incidente_seguridad_interno:${sec.ticketId}:alerta_66h:email`)?.subject).toBe("Incidente de seguridad · ticket TK-2026-9101 · faltan 6 horas para el plazo");
    expect(internalAll.find((r) => r.dedupeKey === `incidente_seguridad_interno:${sec.ticketId}:vencido:whatsapp`)?.body).toContain("venció el plazo de 72 horas sin que el cliente confirmara su aviso a la ANTAI");
    expect(await rowsFor(sec.ticketId, "incidente_seguridad_aviso")).toHaveLength(3);
    expect(await rowsFor(sec.ticketId, "incidente_seguridad_recordatorio")).toHaveLength(6);

    // a deadline already past at confirmation (SEC6) → "lo antes posible"
    const late = uuidv7();
    tickets.push(late);
    const pastKnown = new Date(Date.now() - 80 * 3_600_000).toISOString();
    await inTx((t) => helpdesk.onSecurityNotice(t, notice({ ticketId: late, knownAt: pastKnown, deadlineAt: new Date(Date.parse(pastKnown) + 72 * 3_600_000).toISOString(), hoursLeft: 0 }), meta()));
    expect((await rowsFor(late, "incidente_seguridad_aviso")).find((r) => r.channel === "whatsapp")?.body).toContain("lo antes posible: el plazo de 72 horas venció el ");

    // unset internal recipients → skipped with a warn, no row
    const warn = vi.fn();
    const log = { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger;
    const bare = { ...env, NOTIF_INTERNAL_WHATSAPP: undefined, NOTIF_INTERNAL_EMAIL: undefined };
    const probe = new HelpdeskNotifier(new NotifyService(db, app.get(OutboxWriter), log, bare, app.get(WhatsappAdapter), app.get(EmailAdapter)), bare, log);
    const silent = uuidv7();
    tickets.push(silent);
    await inTx((t) => probe.onSecurityNotice(t, notice({ ticketId: silent, stage: "alerta_66h", hoursLeft: 6 }), meta()));
    expect(await rowsFor(silent)).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ template: "incidente_seguridad_interno", channel: "whatsapp" }), "internal recipient not configured");
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ template: "incidente_seguridad_interno", channel: "email" }), "internal recipient not configured");
  });

  it("A1-H10 the security hint: onTicketCreated with suspectedSecurity → incidente_seguridad_posible internal with the phrase (even with notifyCustomer false); kind incidente_seguridad → none; onTicketUpdated → the same alert once per ticket", async () => {
    const hinted = ticketCreated({ number: "TK-2026-9102", company: `TEST Pista ${RUN}`, notifyCustomer: false, classification: { rule: "palabras: correo", auto: true, suspectedSecurity: "nos hackearon" } });
    tickets.push(hinted.ticketId);
    await inTx((t) => helpdesk.onTicketCreated(t, hinted, meta()));
    await inTx((t) => helpdesk.onTicketCreated(t, hinted, meta()));
    const alert = await rowsFor(hinted.ticketId, "incidente_seguridad_posible");
    expect(alert.map((r) => r.toAddr).sort()).toEqual([INTERNAL_EMAIL, INTERNAL_WA].sort());
    for (const r of alert) {
      expect(r.correlation).toEqual({ ticketId: hinted.ticketId });
      expect(r.body).toContain("«nos hackearon»");
      expect(r.body).toContain(`TEST Pista ${RUN}`);
      expect(r.dedupeKey).toBe(`incidente_seguridad_posible:${hinted.ticketId}:${r.channel}`);
    }
    expect(alert.find((r) => r.channel === "email")?.subject).toBe("Posible incidente de seguridad · ticket TK-2026-9102");
    expect(await rowsFor(hinted.ticketId, "ticket_abierto")).toHaveLength(0);

    const confirmed = ticketCreated({ number: "TK-2026-9103", kind: "incidente_seguridad", notifyCustomer: false, classification: { rule: "manual", auto: false, suspectedSecurity: "nos hackearon" } });
    tickets.push(confirmed.ticketId);
    await inTx((t) => helpdesk.onTicketCreated(t, confirmed, meta()));
    expect(await rowsFor(confirmed.ticketId)).toHaveLength(0);

    const updated = (ticketId: string, phrase: string | undefined) =>
      TicketActualizado.payload.parse({
        ticketId,
        number: "TK-2026-9104",
        notifyCustomer: false,
        change: "mensaje_cliente",
        status: "en_proceso",
        kind: "solicitud",
        priority: "media",
        slaPaused: false,
        at: new Date().toISOString(),
        ...(phrase ? { suspectedSecurity: phrase } : {}),
      });
    // the hint on a follow-up of the first ticket: still one alert per ticket
    await inTx((t) => helpdesk.onTicketUpdated(t, updated(hinted.ticketId, "me robaron la contraseña"), meta()));
    expect(await rowsFor(hinted.ticketId, "incidente_seguridad_posible")).toHaveLength(2);
    const printer = uuidv7();
    tickets.push(printer);
    await inTx((t) => helpdesk.onTicketUpdated(t, updated(printer, undefined), meta()));
    expect(await rowsFor(printer)).toHaveLength(0);
    await inTx((t) => helpdesk.onTicketUpdated(t, updated(printer, "me robaron la contraseña"), meta()));
    await inTx((t) => helpdesk.onTicketUpdated(t, updated(printer, "me robaron la contraseña"), meta()));
    const followUp = await rowsFor(printer, "incidente_seguridad_posible");
    expect(followUp).toHaveLength(2);
    expect(followUp.find((r) => r.channel === "whatsapp")?.body).toContain("Posible incidente de seguridad en el ticket TK-2026-9104 de cliente sin cuenta: el mensaje menciona «me robaron la contraseña».");
  });

  it("A1-H11 onLinkDown → reclamo_operador v2 with the account bullet; onLinkRecovered with creditClaim → reclamo_operador_credito (carrier, else internal with the prefix) citing art. 244 with the claim and account lines + enlace_recuperado_credito; without → enlace_recuperado", async () => {
    const local = testPhone();
    const wa = waId(local);
    const accountId = await seedAccount(`TEST Enlace Credito ${RUN}, S.A.`, local, [{ name: "Rosa Prueba", phone: local }]);
    const carrierEmail = `noc-credito+${RUN}@operador.test`;
    emails.push(carrierEmail);
    const base = {
      monitorId: uuidv7(),
      accountId,
      siteId: uuidv7(),
      siteName: "Sede principal",
      siteAddress: "Calle 50, San Francisco",
      company: `TEST Enlace Credito ${RUN}, S.A.`,
      target: "http://127.0.0.1:9/",
    };
    const carrier = { name: "Operador Demo", email: carrierEmail, circuitId: "CIR-9", accountRef: "CTA-TEST-1" };
    const downAt = "2026-11-12T15:30:00.000Z";
    const ticketId = uuidv7();
    const incidentId = uuidv7();
    tickets.push(ticketId);
    await inTx((t) =>
      helpdesk.onLinkDown(
        t,
        EnlaceCaido.payload.parse({ ...base, ticketId, incidentId, method: "http", downAt, detectedAt: "2026-11-12T15:32:00.000Z", consecutiveFailures: 3, reopened: false, carrier }),
        meta(),
      ),
    );
    const [claim] = await rowsFor(ticketId, "reclamo_operador");
    expect(claim?.body).toContain("- Sede: Sede principal, Calle 50, San Francisco\n- Cuenta del cliente con el operador: CTA-TEST-1\n- Sin servicio desde el jueves, 12 de noviembre a las 10:30 a. m. (hora de Panamá)");

    const up = (over: Record<string, unknown>) =>
      EnlaceRecuperado.payload.parse({ ...base, ticketId, incidentId, downAt, upAt: "2026-11-12T22:30:00.000Z", downtimeMin: 420, carrier, carrierClaimNumber: "R-TEST-1", creditClaim: { thresholdMin: 360 }, ...over });
    await inTx((t) => helpdesk.onLinkRecovered(t, up({}), meta()));
    await inTx((t) => helpdesk.onLinkRecovered(t, up({}), meta()));
    const credit = await rowsFor(ticketId, "reclamo_operador_credito");
    expect(credit).toHaveLength(1);
    expect(credit[0]).toMatchObject({ channel: "email", toAddr: carrierEmail, dedupeKey: `reclamo_operador_credito:${incidentId}`, correlation: { ticketId, accountId } });
    expect(credit[0]?.subject).toBe(`Solicitud de crédito por interrupción de 7 h · circuito CIR-9 · TEST Enlace Credito ${RUN}, S.A.`);
    const body = credit[0]?.body ?? "";
    expect(body).toContain("artículo 244");
    expect(body).not.toContain("10130");
    expect(body).toContain("Número de reclamo: R-TEST-1.");
    expect(body).toContain("; cuenta del cliente: CTA-TEST-1)");
    expect(body).toContain("La interrupción superó las 6 horas.");
    const customer = await rowsFor(ticketId, "enlace_recuperado_credito");
    expect(customer).toHaveLength(1);
    expect(customer[0]).toMatchObject({ toAddr: wa, dedupeKey: `enlace_recuperado:${incidentId}` });
    expect(customer[0]?.body).toContain("Estuvo caído 7 h. Como el corte superó las 6 horas, pedimos a tu proveedor de internet, en tu nombre, el crédito proporcional");
    expect(await rowsFor(ticketId, "enlace_recuperado")).toHaveLength(0);

    // no carrier e-mail → the internal mailbox with the prefix
    const noMail = uuidv7();
    tickets.push(noMail);
    await inTx((t) => helpdesk.onLinkRecovered(t, up({ ticketId: noMail, incidentId: uuidv7(), carrier: { name: "Operador Demo" }, carrierClaimNumber: undefined }), meta()));
    const [fallback] = await rowsFor(noMail, "reclamo_operador_credito");
    expect(fallback).toMatchObject({ toAddr: INTERNAL_EMAIL });
    expect(fallback?.subject).toBe(`[Sin correo del operador] Solicitud de crédito por interrupción de 7 h · circuito sin dato · TEST Enlace Credito ${RUN}, S.A.`);
    expect(fallback?.body).not.toContain("Número de reclamo");
    expect(fallback?.body).toContain("Calle 50, San Francisco) estuvo interrumpido");

    // without creditClaim → enlace_recuperado exactly as in Phase 3
    const short = uuidv7();
    tickets.push(short);
    await inTx((t) => helpdesk.onLinkRecovered(t, up({ ticketId: short, incidentId: uuidv7(), downtimeMin: 30, creditClaim: undefined }), meta()));
    expect(await rowsFor(short, "reclamo_operador_credito")).toHaveLength(0);
    const plainBack = await rowsFor(short, "enlace_recuperado");
    expect(plainBack).toHaveLength(1);
    expect(plainBack[0]?.body).toBe("Buenas noticias, Rosa Prueba: el internet de Sede principal volvió a funcionar el jueves, 12 de noviembre a las 5:30 p. m. Estuvo caído 30 min. Si notas algo raro, escríbenos por aquí.");
  });

  it("A1-H12 a queued incidente_seguridad_aviso that fails MAX_ATTEMPTS times → one incidente_seguridad_aviso_fallido per internal channel, {ticketId} only", async () => {
    const ticketId = uuidv7();
    tickets.push(ticketId);
    const failing = `rebota+${RUN}@cliente.test`;
    emails.push(failing);
    const id = await inTx((t) =>
      notify.queue(t, {
        channel: "email",
        to: failing,
        templateCode: "incidente_seguridad_aviso",
        variables: { name: "Ana", company: `TEST Rebote ${RUN}`, number: "TK-2026-9105", knownAt: "", plazo: "", summary: "", measures: "", personalData: "" },
        correlation: { ticketId, accountId: sec.accountId },
        dedupeKey: `incidente_seguridad_aviso:${ticketId}:email:${failing}`,
      }),
    );
    await db.update(schema.messages).set({ attempts: 4 }).where(eq(schema.messages.id, id));
    const mail = app.get(EmailAdapter);
    const original = mail.send.bind(mail);
    const spy = vi.spyOn(mail, "send").mockImplementation(async (to: string, subject: string, text: string) => {
      if (to === failing) throw new Error("550 mailbox unavailable");
      return original(to, subject, text);
    });
    try {
      for (let pass = 0; pass < 10; pass++) {
        await notify.tick();
        const [row] = await db.select({ status: schema.messages.status }).from(schema.messages).where(eq(schema.messages.id, id));
        if (row?.status === "failed") break;
      }
    } finally {
      spy.mockRestore();
    }
    const [failed] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(failed).toMatchObject({ status: "failed", attempts: 5 });
    const alerts = await rowsFor(ticketId, "incidente_seguridad_aviso_fallido");
    expect(alerts.map((r) => r.toAddr).sort()).toEqual([INTERNAL_EMAIL, INTERNAL_WA].sort());
    for (const r of alerts) {
      expect(r.correlation).toEqual({ ticketId });
      expect(r.dedupeKey).toBe(`incidente_seguridad_aviso_fallido:${id}:${r.channel}`);
      expect(r.body).toContain(`del ticket TK-2026-9105 a TEST Rebote ${RUN} por correo (${failing}): 550 mailbox unavailable.`);
      expect(r.body).toContain(`http://localhost:3101/tickets/${ticketId}`);
    }
  });
});
