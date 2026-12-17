import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  ALL_EVENTS,
  AddonActualizado,
  CostoOperadorAbsorbido,
  ReclamoAviso,
  CobroFallido,
  ContratoActivado,
  ContratoCancelado,
  ContratoFirmado,
  ContratoPorVencer,
  CotizacionAceptada,
  CotizacionEnviada,
  CuentaActualizada,
  CuentaReactivada,
  CuentaSuspendida,
  DocumentoFiscalRechazado,
  EVENTS_BY_SUBJECT,
  FacturaEmitida,
  FacturaPagada,
  FacturaVencida,
  IncidenteSeguridadAviso,
  LeadCreado,
  MedioPagoSolicitado,
  NotaCreditoEmitida,
  PagoRegistrado,
  ReembolsoProcesado,
  PlanActualizado,
  MODULES,
  SECURITY_CONTACT_ROLE,
  SlaIncumplido,
  TicketActualizado,
  TicketCreado,
  VisitaCheckin,
  VisitaConfirmada,
  VisitaExtraAnulada,
  VisitaExtraRechazada,
  VisitaExtraRequerida,
  chargeModeSchema,
  contractExitSchema,
  correlationRefsSchema,
  creditNoteReasonSchema,
  extraVisitRefSchema,
  facturacionEvents,
  gatewaySchema,
  priceTermsSchema,
  streamNameFor,
  ticketKindSchema,
  ClientesConsultaRegistrada,
  FacturacionConsultaRegistrada,
  MensajeEnviado,
  MesaConsultaRegistrada,
  MicrosoftUsuarioCambiado,
  NotificacionesConsultaRegistrada,
  ReporteMensualFallido,
  ReporteMensualGenerado,
  accessActionSchema,
  clientesEvents,
  customerDataAccessSchema,
  customerDataResourceSchema,
  mesaEvents,
  notificacionesEvents,
  reportSummarySchema,
  reportesEvents,
  AsientoPendiente,
  ConsentimientoCambiado,
  MensajeFallido,
  MensajeSolicitado,
  PeriodoCerrado,
  PeriodoReabierto,
  PreferenciaCambiada,
  WhatsappRecibido,
  accountingActorSchema,
  accountingSourceKindSchema,
  attributionSchema,
  clickIdKindSchema,
  consentSourceSchema,
  consentStatusSchema,
  contabilidadEvents,
  marketingPurposeSchema,
  mercadeoEvents,
  pendingEntryCodeSchema,
  touchSchema,
  envelopeBaseSchema,
  IntegracionAccesoRegistrado,
  IntegracionInformeTecnicoPublicado,
  IntegracionTicketActualizado,
  IntegracionTicketSolicitado,
  IntegracionUsoMensual,
  IntegracionesConsultaRegistrada,
  UsuariosActualizados,
  integracionesEvents,
  netopsSeveritySchema,
  netopsTicketKindSchema,
  netopsTicketUpdateActionSchema,
  remoteAccessActionSchema,
  ventasEvents,
  catalogoEvents,
  ITEM_KINDS,
  ITEM_KIND_LABEL,
  ITEMS_PLAN_CODE,
  ITEMS_PLAN_NAME,
  MAX_ITEMS,
  contractKindSchema,
  invoiceLineSourceSchema,
  itemLineCode,
  itemLineDescription,
  OperadorActualizado,
  SERVICES_PLAN_CODE,
  ServicioActualizado,
  servicesTermsSchema,
} from "./index.js";
import type { Attribution, Touch } from "./index.js";

/**
 * Phase 8 (ADR-0016) retired the 12 events of the monitoreo module (technical monitoring moved to Vijor NetOps). The
 * historic per-phase counts below therefore count the catalogue *without* monitoreo: Phase 3–4 had 11 monitoreo events,
 * Phase 5 added its consulta.registrada (12). Totals with monitoreo, for the record: 66 (Phase 4), 74 (Phase 5), 80 (Phase 6–7).
 */
const RETIRED_MONITOREO_P4 = 11;
const RETIRED_MONITOREO_P5 = 12;

/** The 7 surviving subjects added in Phase 5 (CONTRACT §3; the monitoreo consulta event retired in Phase 8). */
const P5_NEW_SUBJECTS: readonly string[] = [
  "clientes.consulta.registrada.v1",
  "clientes.microsoft.usuario_cambiado.v1",
  "mesa.consulta.registrada.v1",
  "facturacion.consulta.registrada.v1",
  "notificaciones.consulta.registrada.v1",
  "reportes.reporte_mensual.generado.v1",
  "reportes.reporte_mensual.fallido.v1",
];

/** The 6 subjects added in Phase 6 (CONTRACT §3): the historic count checks below exclude them. */
const P6_NEW_SUBJECTS: readonly string[] = [
  "contabilidad.asiento.pendiente.v1",
  "contabilidad.periodo.cerrado.v1",
  "contabilidad.periodo.reabierto.v1",
  "mercadeo.mensaje.solicitado.v1",
  "mercadeo.consentimiento.cambiado.v1",
  "notificaciones.preferencia.cambiada.v1",
];

/** The 6 subjects added in Phase 8 (CONTRACT §2.2, ADR-0016). */
const P8_NEW_SUBJECTS: readonly string[] = [
  "integraciones.ticket.solicitado.v1",
  "integraciones.ticket.actualizado.v1",
  "integraciones.uso.mensual.v1",
  "integraciones.acceso.registrado.v1",
  "integraciones.informe_tecnico.publicado.v1",
  "integraciones.consulta.registrada.v1",
];

/** The 2 subjects added after Phase 8 by A2 (early termination, customer claims). */
const A2_NEW_SUBJECTS: readonly string[] = ["facturacion.costo_operador.absorbido.v1", "mesa.reclamo.aviso.v1"];

/** The subject added for the inbound e-mail of the Microsoft 365 mailbox (info@). */
const CORREO_NEW_SUBJECTS: readonly string[] = ["notificaciones.correo.recibido.v1"];

/** Everything added after Phase 8 (the historic count checks exclude it). */
/** The 2 subjects added by A4 (Phase 9, ADR-0018): the 2027 services and the carriers. */
const A4_NEW_SUBJECTS: readonly string[] = ["catalogo.servicio.actualizado.v1", "catalogo.operador.actualizado.v1"];
// Plan A (16-12): quote / contract reminders
const PLAN_A_SUBJECTS: readonly string[] = ["ventas.recordatorio.enviado.v1"];

/** Plan B (17-12): staff operations notices. */
const AVISO_SUBJECTS: readonly string[] = ["clientes.aviso.operacion.v1", "facturacion.aviso.operacion.v1", "contabilidad.aviso.operacion.v1"];

/** O4 (2026-12-15): the signed service form of a finished visit. */
const O4_NEW_SUBJECTS: readonly string[] = ["mesa.visita.formulario.v1", "mesa.visita.en_camino.v1", "mesa.instalacion.aceptada.v1", "mesa.visita.anulada.v1"];

/** Everything added after Phase 8 (the historic count checks exclude it). */
const AFTER_P8_SUBJECTS: readonly string[] = [...P8_NEW_SUBJECTS, ...A2_NEW_SUBJECTS, ...CORREO_NEW_SUBJECTS, ...A4_NEW_SUBJECTS, ...O4_NEW_SUBJECTS, ...PLAN_A_SUBJECTS, ...AVISO_SUBJECTS];

/** Everything added after Phase 4 (the Phase-3 and Phase-4 count checks exclude it). */
const AFTER_P4_SUBJECTS: readonly string[] = [...P5_NEW_SUBJECTS, ...P6_NEW_SUBJECTS, ...AFTER_P8_SUBJECTS];

const base = {
  id: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2c",
  occurredAt: "2026-11-06T12:00:00.000Z",
  tenantId: "vijor",
  correlationId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2d",
};

describe("event definitions", () => {
  it("every subject is <module>.<entity>.<event>.v<N> and the module is known", () => {
    for (const ev of ALL_EVENTS) {
      expect(ev.subject).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+\.v\d+$/);
      expect(MODULES).toContain(ev.producer);
      expect(ev.subject.startsWith(`${ev.producer}.`)).toBe(true);
    }
  });

  it("subjects are unique", () => {
    expect(EVENTS_BY_SUBJECT.size).toBe(ALL_EVENTS.length);
  });

  it("stream naming follows ADR-0003", () => {
    expect(streamNameFor("ventas")).toBe("VIJOR_VENTAS");
  });
});

describe("PlanActualizado", () => {
  it("accepts a valid event and refuses a float price", () => {
    const payload = {
      planCode: "negocio",
      type: "soporte",
      name: "Negocio",
      price: { amount: "300.00", currency: "USD" },
      maxUsers: 15,
      visitsIncluded: 2,
      recommended: true,
      active: true,
      itbmsRate: "0.07",
      effectiveFrom: "2026-11-06T00:00:00.000Z",
    };
    const ok = PlanActualizado.safeParse({ ...base, type: "catalogo.plan.actualizado", version: 1, producer: "catalogo", payload });
    expect(ok.success).toBe(true);

    const bad = PlanActualizado.safeParse({
      ...base,
      type: "catalogo.plan.actualizado",
      version: 1,
      producer: "catalogo",
      payload: { ...payload, price: { amount: "300", currency: "USD" } },
    });
    expect(bad.success).toBe(false);
  });

  it("refuses the wrong producer for the subject", () => {
    const r = PlanActualizado.safeParse({
      ...base,
      type: "catalogo.plan.actualizado",
      version: 1,
      producer: "ventas",
      payload: {},
    });
    expect(r.success).toBe(false);
  });
});

describe("LeadCreado", () => {
  it("requires consent and a known need", () => {
    const r = LeadCreado.safeParse({
      ...base,
      type: "ventas.lead.creado",
      version: 1,
      producer: "ventas",
      payload: {
        leadId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e",
        source: "web",
        channel: "formulario_soporte",
        contact: { name: "Ana", phone: "50761124242" },
        need: "soporte",
        consent: true,
      },
    });
    expect(r.success).toBe(true);
  });
});

// ── Phase 3 (CONTRACT §3.7) ──────────────────────────────────────────────────

const T = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e";
const A = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f";
const SLA = { responseMin: 120, onsiteNextBusinessDay: true };
const ADDRESS = "Calle 50, Edificio Demo, Ciudad de Panamá";

/**
 * The surviving new subjects of Phase 3 (24 − 11 monitoreo retired in Phase 8 = 13) and the 2 whose payload grew
 * (additive optional fields).
 */
const PHASE3_SUBJECTS = [
  "mesa.visita.confirmada.v1",
  "mesa.ticket.creado.v1",
  "mesa.ticket.actualizado.v1",
  "mesa.ticket.resuelto.v1",
  "mesa.ticket.cerrado.v1",
  "mesa.sla.escalado.v1",
  "mesa.sla.incumplido.v1",
  "mesa.visita.checkin.v1",
  "mesa.visita.checkout.v1",
  "mesa.visita.sin_checkin.v1",
  "mesa.visita_extra.requerida.v1",
  "mesa.equipo.inventariado.v1",
  "clientes.contrato.activado.v1",
  "clientes.cuenta.actualizada.v1",
  "clientes.usuarios.actualizados.v1",
] as const;

const SAMPLES: Record<string, unknown> = {
  "mesa.visita.confirmada.v1": { visitId: T, ticketId: A, accountId: A, at: "2026-11-13T13:00:00.000Z", durationMin: 120, technicianId: T, technicianName: "Técnico Vijor", address: ADDRESS, kind: "soporte", ticketNumber: "TK-2026-0042", siteId: T, siteName: "Sede principal", customerWhatsapp: "50761234567", contactName: "Ana Pérez", billableExtra: false },
  "mesa.ticket.creado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, channel: "whatsapp", kind: "incidente", priority: "critica", status: "nuevo", subject: "No tenemos internet en la oficina", conversationId: T, customerWhatsapp: "50761234567", openedAt: "2026-11-12T15:00:00.000Z", slaExempt: false, slaPolicyCode: "estandar", slaClockStartsAt: "2026-11-12T15:00:00.000Z", slaResponseDueAt: "2026-11-12T17:00:00.000Z", classification: { rule: "incidente:internet_caido|prioridad:critica", auto: true }, notifyCustomer: true },
  "mesa.ticket.actualizado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, conversationId: T, customerWhatsapp: "50761234567", notifyCustomer: true, change: "respuesta", status: "en_proceso", previousStatus: "nuevo", kind: "incidente", priority: "critica", assigneeId: A, assigneeName: "Técnico Vijor", eventRef: A, replyText: "Ya estamos revisando tu conexión.", replyAuthor: "Coordinación Vijor", slaPaused: false, slaResponseDueAt: "2026-11-12T17:00:00.000Z", firstResponseAt: "2026-11-12T15:20:00.000Z", at: "2026-11-12T15:20:00.000Z" },
  "mesa.ticket.resuelto.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, contractId: A, company: "Cliente Demo SA", conversationId: T, customerWhatsapp: "50761234567", requesterName: "Ana Pérez", channel: "whatsapp", kind: "incidente", priority: "critica", openedAt: "2026-11-12T15:00:00.000Z", resolvedAt: "2026-11-12T18:30:00.000Z", resolvedBy: "Técnico Vijor", resolutionCode: "resuelto_remoto", customerSummary: "Reiniciamos el router y la conexión volvió.", firstResponseAt: "2026-11-12T15:20:00.000Z", responseBusinessMin: 20, slaExempt: false, slaOk: true, breached: { respuesta: false, sitio: false }, notifyCustomer: true },
  "mesa.ticket.cerrado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, conversationId: T, closedAt: "2026-11-15T15:00:00.000Z", closedBy: "Coordinación Vijor", resolutionCode: "resuelto_remoto", resolvedAt: "2026-11-12T18:30:00.000Z", firstResponseAt: "2026-11-12T15:20:00.000Z" },
  "mesa.sla.escalado.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, company: "Cliente Demo SA", level: 60, escalatedTo: "coordinador", assigneeId: A, assigneeName: "Técnico Vijor", priority: "critica", subject: "No tenemos internet en la oficina", dueAt: "2026-11-12T17:00:00.000Z", elapsedBusinessMin: 60, firedAt: "2026-11-12T16:00:00.000Z", simulated: false },
  "mesa.sla.incumplido.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, contractId: A, kind: "respuesta", dueAt: "2026-11-12T17:00:00.000Z", breachedAt: "2026-11-12T17:01:00.000Z", period: "2026-11", channel: "whatsapp", ticketKind: "incidente", priority: "critica", subject: "No tenemos internet en la oficina", simulated: false },
  "mesa.visita.checkin.v1": { visitId: T, ticketId: A, ticketNumber: "TK-2026-0042", accountId: A, kind: "soporte", technicianId: T, technicianName: "Técnico Vijor", at: "2026-11-13T13:05:00.000Z", deviceAt: "2026-11-13T13:04:30.000Z", receivedAt: "2026-11-13T13:05:02.000Z", geo: { lat: 8.9824, lng: -79.5199, accuracyM: 12 }, scheduledAt: "2026-11-13T13:00:00.000Z", address: ADDRESS, late: false, early: false, onsiteDueAt: "2026-11-13T22:00:00.000Z", onsiteOk: true },
  "mesa.visita.checkout.v1": { visitId: T, ticketId: A, accountId: A, contractId: A, kind: "soporte", technicianId: T, at: "2026-11-13T14:35:00.000Z", deviceAt: "2026-11-13T14:34:40.000Z", receivedAt: "2026-11-13T14:35:01.000Z", geo: { lat: 8.9824, lng: -79.5199 }, checkinAt: "2026-11-13T13:05:00.000Z", durationMin: 90, summary: "Se cambió el cable de red del servidor.", photos: 2, billableExtra: false, period: "2026-11", quota: { included: 2, used: 1 } },
  "mesa.visita.sin_checkin.v1": { visitId: T, ticketId: A, ticketNumber: "TK-2026-0042", accountId: A, company: "Cliente Demo SA", kind: "preventiva", technicianId: T, technicianName: "Técnico Vijor", expectedAt: "2026-11-13T13:00:00.000Z", detectedAt: "2026-11-13T13:15:00.000Z", graceMin: 15, address: ADDRESS, simulated: true },
  "mesa.visita_extra.requerida.v1": { accountId: A, contractId: A, period: "2026-11", visitsUsed: 2, visitsIncluded: 2, ticketId: T, visitId: A, scheduledAt: "2026-11-20T13:00:00.000Z" },
  "mesa.equipo.inventariado.v1": { accountId: A, syncedAt: "2026-11-13T14:40:00.000Z", source: "manual", equipment: [{ equipmentId: T, type: "servidor", hostname: "SRV-FILES01", serial: "SN-12345", os: "Windows Server 2022", status: "activo", source: "manual", siteId: A, lastSeenAt: "2026-11-13T14:40:00.000Z" }, { equipmentId: A, assetId: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk", type: "laptop", hostname: "PC-RECEPCION", status: "desconocido", source: "rmm" }] },
  "clientes.contrato.activado.v1": { accountId: A, contractId: T, salesContractId: A, kind: "internet", planCode: "internet_100", users: 0, visitsIncluded: 0, slaPolicy: SLA, startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", autoRenew: true, number: "CTR-2026-0007", planName: "Internet 100 Mbps", sites: ["Sede principal"] },
  "clientes.cuenta.actualizada.v1": { accountId: A, company: "Cliente Demo SA", ruc: "155612345-2-2026", dv: "45", leadId: T, billingEmail: "facturas@clientedemo.test", whatsapp: "61234567", status: "activo", contacts: [{ contactId: T, name: "Ana Pérez", role: "Gerente", phone: "61234567", email: "ana@clientedemo.test", portalAccess: true }], sites: [{ siteId: T, name: "Sede principal", address: ADDRESS, onsiteCoverage: true }], contracts: [{ contractId: T, salesContractId: A, number: "CTR-2026-0006", kind: "soporte", planCode: "negocio", planName: "Negocio", users: 10, visitsIncluded: 2, slaPolicy: SLA, sites: [], startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", status: "activo" }, { contractId: A, salesContractId: T, number: "CTR-2026-0007", kind: "internet", planCode: "internet_100", planName: "Internet 100 Mbps", users: 0, visitsIncluded: 0, slaPolicy: SLA, sites: ["Sede principal"], startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", status: "cancelado", effectiveEndAt: "2026-12-01T05:00:00.000Z" }], reason: "republish" },
  "clientes.usuarios.actualizados.v1": { accountId: A, contractId: T, period: "2026-10", users: 12, contractedUsers: 10, billedUsers: 12, source: "rmm_count" },
};

/** The envelope around a payload: `type` = subject without `.v1`, `producer` = its first segment. */
function envelopeFor(subject: string, payload: unknown) {
  const type = subject.replace(/\.v\d+$/, "");
  return { ...base, type, version: 1, producer: type.split(".")[0], payload };
}

/** A shallow copy of a sample payload, for the negative cases. */
function sample(subject: string): Record<string, unknown> {
  return { ...(SAMPLES[subject] as Record<string, unknown>) };
}

describe("Phase 3 catalogue", () => {
  it("knew 66 events before Phase 5 (28 of Phases 0–2 + 11 mesa + 11 monitoreo + 2 clientes + 3 of A1 + 11 facturacion); 55 survive Phase 8", () => {
    const upToP4 = ALL_EVENTS.filter((e) => !AFTER_P4_SUBJECTS.includes(e.subject));
    expect(upToP4.length).toBe(66 - RETIRED_MONITOREO_P4);
    expect(upToP4.filter((e) => e.producer === "mesa")).toHaveLength(16);
    expect(upToP4.filter((e) => e.producer === "ventas")).toHaveLength(11);
    expect(upToP4.filter((e) => e.producer === "monitoreo")).toHaveLength(0);
    expect(upToP4.filter((e) => e.producer === "clientes")).toHaveLength(7);
  });

  it("has exactly one sample per surviving new or changed subject (13 + 2)", () => {
    expect(PHASE3_SUBJECTS).toHaveLength(15);
    expect(Object.keys(SAMPLES).sort()).toEqual([...PHASE3_SUBJECTS].sort());
  });

  it.each(PHASE3_SUBJECTS)("%s accepts its sample payload", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    expect(def).toBeDefined();
    const r = def?.safeParse(envelopeFor(subject, SAMPLES[subject]));
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success).toBe(true);
  });
});

describe("Phase 3 negatives", () => {
  it("TicketCreado refuses a number that is not TK-YYYY-NNNN", () => {
    const payload = { ...sample(TicketCreado.subject), number: "T-1" };
    expect(TicketCreado.safeParse(envelopeFor(TicketCreado.subject, payload)).success).toBe(false);
  });

  it("SlaIncumplido requires contractId", () => {
    const { contractId: _contractId, ...payload } = sample(SlaIncumplido.subject);
    expect(SlaIncumplido.safeParse(envelopeFor(SlaIncumplido.subject, payload)).success).toBe(false);
  });

  it("VisitaCheckin refuses a latitude of 91", () => {
    const payload = { ...sample(VisitaCheckin.subject), geo: { lat: 91, lng: -79.5199 } };
    expect(VisitaCheckin.safeParse(envelopeFor(VisitaCheckin.subject, payload)).success).toBe(false);
  });

  it("CuentaActualizada never carries credentials: temporaryPassword is stripped from contacts", () => {
    const contact = { contactId: T, name: "Ana Pérez", portalAccess: true, keycloakUserId: "kc-1", temporaryPassword: "Temporal-123" };
    const payload = { ...sample(CuentaActualizada.subject), contacts: [contact] };
    const parsed = CuentaActualizada.parse(envelopeFor(CuentaActualizada.subject, payload));
    expect(parsed.payload.contacts).toHaveLength(1);
    expect(parsed.payload.contacts[0]).not.toHaveProperty("temporaryPassword");
    expect(parsed.payload.contacts[0]).toEqual({ contactId: T, name: "Ana Pérez", portalAccess: true });
  });
});

describe("Phase 2 payloads still parse (additive optional fields only)", () => {
  it("VisitaConfirmada without any Phase-3 field", () => {
    const phase2 = { visitId: T, visitRequestId: A, leadId: A, at: "2026-11-10T13:00:00.000Z", durationMin: 120, technicianId: T, technicianName: "Técnico Vijor", address: ADDRESS };
    const r = VisitaConfirmada.safeParse(envelopeFor(VisitaConfirmada.subject, phase2));
    expect(r.success).toBe(true);
    expect(r.data?.payload).toEqual(phase2);
  });

  it("ContratoActivado without number, planName or sites", () => {
    const phase2 = { accountId: A, contractId: T, salesContractId: A, kind: "soporte", planCode: "negocio", users: 10, visitsIncluded: 2, slaPolicy: SLA, startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z", autoRenew: true, promoCode: "INSTALACION_GRATIS" };
    const r = ContratoActivado.safeParse(envelopeFor(ContratoActivado.subject, phase2));
    expect(r.success).toBe(true);
    expect(r.data?.payload).toEqual(phase2);
  });

  it("the Phase-3 optional fields survive parsing", () => {
    const parsed = ContratoActivado.parse(envelopeFor(ContratoActivado.subject, SAMPLES[ContratoActivado.subject]));
    expect(parsed.payload).toMatchObject({ number: "CTR-2026-0007", planName: "Internet 100 Mbps", sites: ["Sede principal"] });
    const visit = VisitaConfirmada.parse(envelopeFor(VisitaConfirmada.subject, SAMPLES[VisitaConfirmada.subject]));
    expect(visit.payload).toMatchObject({ kind: "soporte", ticketNumber: "TK-2026-0042", billableExtra: false });
  });
});

// ── Amendment A1 (AMENDMENT-A1-CONTRACT §5.1) ────────────────────────────────

const Q = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b30";
const V = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b31";
const SHA = "a".repeat(64);
const SHA2 = "b".repeat(64);
const usd = (amount: string) => ({ amount, currency: "USD" as const });
const EXTRA_VISIT = { accountId: A, ticketId: T, ticketNumber: "TK-2026-0042", visitId: V, scheduledAt: "2026-11-20T13:00:00.000Z", visitsIncluded: 1 };
const ACCOUNT_DRAFT = {
  company: "Cliente Demo SA",
  ruc: "155612345-2-2026",
  dv: "45",
  legalRepresentative: "Ana Pérez",
  billingEmail: "facturas@clientedemo.test",
  whatsapp: "61234567",
  contacts: [
    { name: "Ana Pérez", role: "Gerente", phone: "61234567", email: "ana@clientedemo.test", portalAccess: true },
    { name: "Luis Gómez", role: SECURITY_CONTACT_ROLE, email: "seguridad@clientedemo.test", portalAccess: false },
  ],
  sites: [{ name: "Sede principal", address: ADDRESS, onsiteCoverage: true }],
};
const PRICE_TERMS = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD",
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  extraUserPrice: "20.00",
  extraVisitPrice: "40.00",
  installationValue: "150.00",
  installationWaived: true,
  comboPercent: "10",
  slaCreditPercent: "5",
  slaCreditCapPercent: "30",
};

/** Phase-2 / Phase-3 payloads (no A1 field) of the subjects A1 widened; they must parse and round-trip unchanged. */
const PRE_A1: Record<string, unknown> = {
  "catalogo.addon.actualizado.v1": { addonCode: "usuario_adicional", name: "Usuario adicional", price: usd("15.00"), active: true },
  "ventas.cotizacion.enviada.v1": { quoteId: Q, number: "COT-2026-0010", leadId: T, contact: { name: "Ana Pérez", phone: "61234567" }, company: "Cliente Demo SA", lines: [{ code: "negocio", description: "Plan Negocio", qty: 1, unitPrice: usd("300.00"), lineTotal: usd("300.00") }], subtotal: usd("300.00"), discount: usd("0.00"), itbms: usd("21.00"), total: usd("321.00"), monthlyTotal: usd("321.00"), validUntil: "2026-11-22T05:00:00.000Z", pdfKey: "cotizaciones/COT-2026-0010.pdf", link: { url: "https://vijornetworks.com/cotizacion/abc" } },
  "ventas.cotizacion.aceptada.v1": { quoteId: Q, leadId: T, acceptedAt: "2026-11-08T15:00:00.000Z" },
  "ventas.contrato.firmado.v1": { contractId: T, number: "CTR-2026-0010", leadId: T, quoteId: Q, account: ACCOUNT_DRAFT, planCode: "negocio", planName: "Negocio", users: 10, visitsIncluded: 1, monthlyTotal: usd("401.25"), termMonths: 12, startAt: "2026-11-09T05:00:00.000Z", pdfKey: "contratos/CTR-2026-0010.pdf", ndaKey: "contratos/CTR-2026-0010-nda.pdf", signature: { method: "otp_whatsapp", signerName: "Ana Pérez", at: "2026-11-08T16:00:00.000Z", ip: "203.0.113.7", pdfSha256: SHA } },
  "clientes.contrato.por_vencer.v1": { accountId: A, contractId: T, endAt: "2027-11-09T05:00:00.000Z", daysLeft: 60 },
  "mesa.ticket.creado.v1": SAMPLES["mesa.ticket.creado.v1"],
  "mesa.ticket.actualizado.v1": SAMPLES["mesa.ticket.actualizado.v1"],
  "mesa.visita_extra.requerida.v1": SAMPLES["mesa.visita_extra.requerida.v1"],
};

const A1_SUBJECTS = [
  "catalogo.addon.actualizado.v1",
  "ventas.cotizacion.enviada.v1",
  "ventas.cotizacion.aceptada.v1",
  "ventas.contrato.firmado.v1",
  "ventas.visita_extra.rechazada.v1",
  "clientes.contrato.por_vencer.v1",
  "mesa.ticket.creado.v1",
  "mesa.ticket.actualizado.v1",
  "mesa.visita_extra.requerida.v1",
  "mesa.visita_extra.anulada.v1",
  "mesa.incidente_seguridad.aviso.v1",
] as const;

const pre = (subject: string) => PRE_A1[subject] as Record<string, unknown>;

/** One sample per A1 subject (kept apart from SAMPLES so the Phase-3 "one sample per subject" test is unchanged). */
const A1_SAMPLES: Record<string, unknown> = {
  "catalogo.addon.actualizado.v1": { addonCode: "visita_adicional", name: "Visita adicional", price: usd("40.00"), active: true, billing: "unico", effectiveFrom: "2026-11-07T05:00:00.000Z" },
  "ventas.cotizacion.enviada.v1": {
    ...pre("ventas.cotizacion.enviada.v1"),
    number: "COT-2026-0011",
    lines: [{ code: "visita_adicional", description: "Visita adicional en sitio (TK-2026-0042)", qty: 1, unitPrice: usd("40.00"), lineTotal: usd("40.00") }],
    subtotal: usd("40.00"),
    itbms: usd("2.80"),
    total: usd("42.80"),
    monthlyTotal: usd("0.00"),
    kind: "visita_extra",
    extraVisit: EXTRA_VISIT,
  },
  "ventas.cotizacion.aceptada.v1": { ...pre("ventas.cotizacion.aceptada.v1"), kind: "visita_extra", accountId: A, extraVisit: EXTRA_VISIT, total: usd("42.80") },
  "ventas.contrato.firmado.v1": {
    ...pre("ventas.contrato.firmado.v1"),
    signature: { method: "otp_whatsapp", signerName: "Ana Pérez", at: "2026-11-08T16:00:00.000Z", ip: "203.0.113.7", pdfSha256: SHA, signerRole: "Representante legal", authorityDeclared: true, remoteAccessAuthorized: true, phoneVerified: true, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", signedPdfSha256: SHA2 },
    link: { url: "https://vijornetworks.com/contrato/abc" },
    templateVersion: "2026-11-A1",
    priceTerms: PRICE_TERMS,
  },
  "ventas.visita_extra.rechazada.v1": { quoteId: Q, number: "COT-2026-0011", accountId: A, ticketId: T, visitId: V, rejectedAt: "2026-11-19T14:00:00.000Z", reason: "Lo resolvemos nosotros" },
  "clientes.contrato.por_vencer.v1": { ...pre("clientes.contrato.por_vencer.v1"), number: "CTR-2026-0010", kind: "soporte", termMonths: 12, autoRenew: true },
  "mesa.ticket.creado.v1": { ...pre("mesa.ticket.creado.v1"), kind: "incidente", classification: { rule: "incidente:internet_caido|prioridad:critica", auto: true, suspectedSecurity: "nos hackearon" } },
  "mesa.ticket.actualizado.v1": { ...pre("mesa.ticket.actualizado.v1"), change: "clasificacion", kind: "incidente_seguridad" },
  "mesa.visita_extra.requerida.v1": { ...pre("mesa.visita_extra.requerida.v1"), ticketNumber: "TK-2026-0042" },
  "mesa.visita_extra.anulada.v1": { visitId: V, ticketId: T, ticketNumber: "TK-2026-0042", accountId: A, quoteId: Q, scheduledAt: "2026-11-20T13:00:00.000Z", reason: "sin_aceptar", at: "2026-11-20T11:00:00.000Z" },
  "mesa.incidente_seguridad.aviso.v1": { ticketId: T, number: "TK-2026-0042", accountId: A, company: "Cliente Demo SA", stage: "confirmado", knownAt: "2026-11-12T15:00:00.000Z", deadlineAt: "2026-11-15T15:00:00.000Z", hoursLeft: 72, personalData: "por_determinar", summary: "Acceso no autorizado a una cuenta de correo.", measures: "Cambiamos la contraseña y cerramos las sesiones abiertas.", contactName: "Luis Gómez", customerWhatsapp: "50761234567", confirmedBy: "Coordinación Vijor", simulated: true },
};

function a1(subject: string): Record<string, unknown> {
  return { ...(A1_SAMPLES[subject] as Record<string, unknown>) };
}

function parses(subject: string, payload: unknown): boolean {
  const def = EVENTS_BY_SUBJECT.get(subject);
  if (!def) throw new Error(`unknown subject ${subject}`);
  return def.safeParse(envelopeFor(subject, payload)).success;
}

describe("A1 catalogue", () => {
  it("adds exactly three subjects", () => {
    for (const ev of [IncidenteSeguridadAviso, VisitaExtraAnulada, VisitaExtraRechazada]) expect(EVENTS_BY_SUBJECT.get(ev.subject)).toBe(ev);
    expect(IncidenteSeguridadAviso.subject).toBe("mesa.incidente_seguridad.aviso.v1");
    expect(VisitaExtraAnulada.subject).toBe("mesa.visita_extra.anulada.v1");
    expect(VisitaExtraRechazada.subject).toBe("ventas.visita_extra.rechazada.v1");
  });

  it("has one A1 sample per new or widened subject (3 + 8; the 2 widened monitoreo link events retired in Phase 8)", () => {
    expect(A1_SUBJECTS).toHaveLength(11);
    expect(Object.keys(A1_SAMPLES).sort()).toEqual([...A1_SUBJECTS].sort());
  });

  it.each(A1_SUBJECTS)("%s accepts its A1 sample and keeps every field", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    expect(def).toBeDefined();
    const r = def?.safeParse(envelopeFor(subject, A1_SAMPLES[subject]));
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success && r.data.payload).toEqual(A1_SAMPLES[subject]);
  });

  it("TicketActualizado carries suspectedSecurity on a customer message", () => {
    const payload = { ...sample(TicketActualizado.subject), change: "mensaje_cliente", suspectedSecurity: "ransomware" };
    const parsed = TicketActualizado.parse(envelopeFor(TicketActualizado.subject, payload));
    expect(parsed.payload.suspectedSecurity).toBe("ransomware");
  });

  it("ticketKindSchema gains incidente_seguridad at the end", () => {
    expect(ticketKindSchema.options).toEqual(["incidente", "solicitud", "mantenimiento", "alerta_rmm", "enlace", "incidente_seguridad"]);
  });

  it("exports the security contact role", () => {
    expect(SECURITY_CONTACT_ROLE).toBe("Seguridad y datos personales");
  });

  it("priceTermsSchema accepts the v2 terms", () => {
    expect(priceTermsSchema.safeParse(PRICE_TERMS).success).toBe(true);
  });
});

describe("A2: early termination and customer claims", () => {
  const T = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
  it("facturacion.costo_operador.absorbido.v1 carries money objects and the site index", () => {
    const ok = {
      costId: T,
      accountId: T,
      subscriptionId: T,
      contractId: T,
      siteIdx: 0,
      site: "Sede principal",
      amount: usd("410.00"),
      penalty: usd("300.00"),
      installation: usd("110.00"),
      reference: "OP-123",
      effectiveAt: "2026-11-20T05:00:00.000Z",
      recordedAt: "2026-11-20T15:00:00.000Z",
    };
    expect(CostoOperadorAbsorbido.subject).toBe("facturacion.costo_operador.absorbido.v1");
    expect(CostoOperadorAbsorbido.payload.safeParse(ok).success).toBe(true);
    expect(CostoOperadorAbsorbido.payload.safeParse({ ...ok, amount: "410.00" }).success).toBe(false);
    expect(CostoOperadorAbsorbido.payload.safeParse({ ...ok, siteIdx: -1 }).success).toBe(false);
  });
  it("mesa.reclamo.aviso.v1: three stages, RC- numbers, never negative days", () => {
    const ok = {
      ticketId: T,
      number: "TK-2026-0042",
      claimNumber: "RC-2026-0001",
      stage: "por_vencer",
      channel: "whatsapp",
      receivedAt: "2026-11-20T15:00:00.000Z",
      dueAt: "2026-12-05T05:00:00.000Z",
      businessDaysLeft: 3,
      simulated: false,
    };
    expect(ReclamoAviso.subject).toBe("mesa.reclamo.aviso.v1");
    expect(ReclamoAviso.payload.safeParse(ok).success).toBe(true);
    for (const stage of ["por_vencer", "ultimo_dia", "vencido"]) expect(ReclamoAviso.payload.safeParse({ ...ok, stage }).success).toBe(true);
    expect(ReclamoAviso.payload.safeParse({ ...ok, stage: "recordatorio" }).success).toBe(false);
    expect(ReclamoAviso.payload.safeParse({ ...ok, claimNumber: "TK-2026-0001" }).success).toBe(false);
    expect(ReclamoAviso.payload.safeParse({ ...ok, businessDaysLeft: -1 }).success).toBe(false);
  });
});

describe("A2: resold internet link (concession ASEP 500)", () => {
  const link = { site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Proveedor X" };

  it("priceTerms.internetLinks is optional and survives ContratoFirmado and ContratoActivado", () => {
    const terms = { ...PRICE_TERMS, internetLinks: [link] };
    const parsed = priceTermsSchema.parse(terms);
    expect(parsed.internetLinks).toEqual([link]);
    expect(parses(ContratoFirmado.subject, { ...a1(ContratoFirmado.subject), priceTerms: terms })).toBe(true);
    expect(priceTermsSchema.parse(PRICE_TERMS).internetLinks).toBeUndefined();
  });

  it("refuses a link price without 2 dp, a zero speed or an empty carrier", () => {
    expect(priceTermsSchema.safeParse({ ...PRICE_TERMS, internetLinks: [{ ...link, monthlyPrice: "65" }] }).success).toBe(false);
    expect(priceTermsSchema.safeParse({ ...PRICE_TERMS, internetLinks: [{ ...link, speedMbps: 0 }] }).success).toBe(false);
    expect(priceTermsSchema.safeParse({ ...PRICE_TERMS, internetLinks: [{ ...link, carrier: "" }] }).success).toBe(false);
  });

  it("AddonActualizado accepts pricing cotizado and refuses an unknown pricing", () => {
    const p = { addonCode: "enlace_reventa", name: "Enlace de internet (reventa)", price: usd("0.00"), active: true, billing: "mensual" };
    expect(AddonActualizado.payload.safeParse({ ...p, pricing: "cotizado" }).success).toBe(true);
    expect(AddonActualizado.payload.safeParse(p).success).toBe(true);
    expect(AddonActualizado.payload.safeParse({ ...p, pricing: "gratis" }).success).toBe(false);
  });
});

describe("A1 negatives", () => {
  it("IncidenteSeguridadAviso refuses stage recordatorio_12h", () => {
    expect(parses(IncidenteSeguridadAviso.subject, { ...a1(IncidenteSeguridadAviso.subject), stage: "recordatorio_12h" })).toBe(false);
  });

  it("IncidenteSeguridadAviso refuses hoursLeft -1", () => {
    expect(parses(IncidenteSeguridadAviso.subject, { ...a1(IncidenteSeguridadAviso.subject), hoursLeft: -1 })).toBe(false);
  });

  it("VisitaExtraAnulada refuses reason olvidada", () => {
    expect(parses(VisitaExtraAnulada.subject, { ...a1(VisitaExtraAnulada.subject), reason: "olvidada" })).toBe(false);
  });

  it("ContratoFirmado refuses priceTerms.extraVisitPrice without 2 dp", () => {
    expect(parses(ContratoFirmado.subject, { ...a1(ContratoFirmado.subject), priceTerms: { ...PRICE_TERMS, extraVisitPrice: "40" } })).toBe(false);
    expect(priceTermsSchema.safeParse({ ...PRICE_TERMS, extraVisitPrice: "40" }).success).toBe(false);
  });

  it("TicketCreado refuses kind seguridad", () => {
    expect(parses(TicketCreado.subject, { ...a1(TicketCreado.subject), kind: "seguridad" })).toBe(false);
  });

  it("an empty suspectedSecurity is refused on TicketCreado and TicketActualizado", () => {
    expect(parses(TicketCreado.subject, { ...a1(TicketCreado.subject), classification: { rule: "x", auto: true, suspectedSecurity: "" } })).toBe(false);
    expect(parses(TicketActualizado.subject, { ...a1(TicketActualizado.subject), suspectedSecurity: "" })).toBe(false);
  });

  it("CotizacionEnviada refuses an unknown kind", () => {
    expect(parses(CotizacionEnviada.subject, { ...a1(CotizacionEnviada.subject), kind: "visita" })).toBe(false);
  });

  it("VisitaExtraRequerida refuses a ticketNumber that is not TK-YYYY-NNNN", () => {
    expect(parses(VisitaExtraRequerida.subject, { ...a1(VisitaExtraRequerida.subject), ticketNumber: "T-1" })).toBe(false);
  });

  it("ContratoFirmado never carries the signer ID number: signerIdNumber is stripped", () => {
    const s = a1(ContratoFirmado.subject);
    const payload = { ...s, signature: { ...(s["signature"] as Record<string, unknown>), signerIdNumber: "8-888-8888" } };
    const parsed = ContratoFirmado.parse(envelopeFor(ContratoFirmado.subject, payload));
    expect(parsed.payload.signature).not.toHaveProperty("signerIdNumber");
    expect(parsed.payload.signature).toEqual(s["signature"]);
  });
});

describe("pre-A1 payloads still parse and round-trip (additive optional fields only)", () => {
  it.each(Object.keys(PRE_A1))("%s without any A1 field", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    const r = def?.safeParse(envelopeFor(subject, PRE_A1[subject]));
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success && r.data.payload).toEqual(PRE_A1[subject]);
  });

  it("the typed definitions of the widened subjects are the ones registered", () => {
    for (const ev of [AddonActualizado, CotizacionEnviada, CotizacionAceptada, ContratoFirmado, ContratoPorVencer, TicketCreado, TicketActualizado, VisitaExtraRequerida]) {
      expect(EVENTS_BY_SUBJECT.get(ev.subject)).toBe(ev);
      expect(PRE_A1).toHaveProperty([ev.subject]);
    }
  });
});

// ── Phase 4 (CONTRACT §3.3) ──────────────────────────────────────────────────

const INV = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b40";
const PAY = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b41";
const NC = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b42";
const SUS = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b43";
const SET = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b44";
const REF = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b45";
const INVOICE_LINK = { url: "https://vijornetworks.com/factura/abc" };

const P4_SUBJECTS = [
  "facturacion.factura.emitida.v1",
  "facturacion.factura.pagada.v1",
  "facturacion.cobro.fallido.v1",
  "facturacion.factura.vencida.v1",
  "facturacion.cuenta.suspendida.v1",
  "facturacion.cuenta.reactivada.v1",
  "facturacion.nota_credito.emitida.v1",
  "facturacion.medio_pago.solicitado.v1",
  "facturacion.documento_fiscal.rechazado.v1",
  "facturacion.pago.registrado.v1",
  "facturacion.reembolso.procesado.v1",
] as const;

/** One valid payload per Phase-4 subject; money is always `usd("…")`, never a bare string. */
const P4_SAMPLES: Record<string, unknown> = {
  "facturacion.factura.emitida.v1": {
    invoiceId: INV,
    number: "FAC-2026-000001",
    fiscalNumber: "FE-01-001-0000000001",
    accountId: A,
    company: "Cliente Demo SA",
    kind: "mensual",
    period: "2026-12",
    lines: [
      { code: "plan:negocio", description: "Plan Negocio (diciembre 2026)", qty: "1", unitPrice: usd("375.00"), amount: usd("375.00"), source: "plan", period: "2026-12" },
      { code: "conecta:sede", description: "Conecta: gestión de enlace por sede", qty: "1", unitPrice: usd("79.00"), amount: usd("79.00"), source: "conecta", period: "2026-12" },
      { code: "usuarios_conteo", description: "Usuarios adicionales según conteo (noviembre 2026)", qty: "3", unitPrice: usd("20.00"), amount: usd("60.00"), source: "usuarios_conteo", period: "2026-11" },
      { code: "combo:negocio", description: "Descuento combo 10 %", qty: "1", unitPrice: usd("-51.40"), amount: usd("-51.40"), source: "combo", period: "2026-12" },
      { code: "credito_sla:TK-2026-0042", description: "Crédito por SLA (TK-2026-0042)", qty: "1", unitPrice: usd("-37.50"), amount: usd("-37.50"), source: "credito_sla" },
    ],
    subtotal: usd("514.00"),
    discount: usd("88.90"),
    itbms: usd("29.76"),
    total: usd("454.86"),
    balance: usd("454.86"),
    issuedAt: "2026-12-01T12:00:00.000Z",
    dueAt: "2026-12-07T05:00:00.000Z",
    dueDate: "2026-12-06",
    cufe: "FE-SIM-0123456789ABCDEF",
    pacSimulated: true,
    pdfKey: "facturas/FAC-2026-000001.pdf",
    link: INVOICE_LINK,
    firstInvoice: false,
    charge: { mode: "automatico", gateway: "tarjeta", methodLabel: "Visa terminada en 4242" },
  },
  "facturacion.factura.pagada.v1": { invoiceId: INV, number: "FAC-2026-000001", accountId: A, paymentId: PAY, channel: "tarjeta", amount: usd("454.86"), paidAt: "2026-12-01T12:05:00.000Z", methodLabel: "Visa terminada en 4242", link: INVOICE_LINK },
  "facturacion.cobro.fallido.v1": { invoiceId: INV, number: "FAC-2026-000001", accountId: A, paymentId: PAY, gateway: "ach", attempt: 1, amount: usd("454.86"), reason: "Fondos insuficientes", nextAttemptAt: "2026-12-04T12:00:00.000Z", final: false, methodLabel: "ACH Banco Demo ****1234", link: INVOICE_LINK },
  "facturacion.factura.vencida.v1": { invoiceId: INV, number: "FAC-2026-000001", accountId: A, total: usd("454.86"), balance: usd("454.86"), dueAt: "2026-12-07T05:00:00.000Z", dueDate: "2026-12-06", daysOverdue: 15, serviceInForce: true, suspensionAt: "2026-12-25T13:00:00.000Z", link: INVOICE_LINK },
  "facturacion.cuenta.suspendida.v1": { accountId: A, suspensionId: SUS, reason: "mora", balance: usd("454.86"), invoices: [{ invoiceId: INV, number: "FAC-2026-000001", balance: usd("454.86") }], suspendedAt: "2026-12-25T13:00:00.000Z", link: INVOICE_LINK },
  "facturacion.cuenta.reactivada.v1": { accountId: A, suspensionId: SUS, reason: "pago", reactivatedAt: "2026-12-26T15:00:00.000Z" },
  "facturacion.nota_credito.emitida.v1": {
    creditNoteId: NC,
    number: "NC-2026-000001",
    fiscalNumber: "FE-04-001-0000000001",
    accountId: A,
    invoiceId: INV,
    invoiceNumber: "FAC-2026-000001",
    reason: "garantia",
    subtotal: usd("425.10"),
    itbms: usd("29.76"),
    total: usd("454.86"),
    refund: { amount: usd("454.86"), channel: "tarjeta", status: "pendiente", methodLabel: "Visa terminada en 4242" },
    cufe: "FE-SIM-FEDCBA9876543210",
    pacSimulated: true,
    pdfKey: "notas-credito/NC-2026-000001.pdf",
    link: { url: "https://vijornetworks.com/nota-credito/abc" },
    issuedAt: "2026-12-10T15:00:00.000Z",
  },
  "facturacion.medio_pago.solicitado.v1": { accountId: A, setupId: SET, reason: "alta", link: { url: "https://vijornetworks.com/cobro-automatico/abc" }, expiresAt: "2026-12-31T05:00:00.000Z" },
  "facturacion.documento_fiscal.rechazado.v1": { docKind: "factura", docId: INV, number: "FAC-2026-000001", accountId: A, company: "Cliente Demo SA", code: "RECHAZO", message: "El RUC del receptor no es válido.", retryable: false, at: "2026-12-01T12:01:00.000Z" },
  "facturacion.pago.registrado.v1": { paymentId: PAY, invoiceId: INV, invoiceNumber: "FAC-2026-000001", accountId: A, channel: "manual", kind: "retencion", amount: usd("14.88"), feeEstimated: usd("0.00"), itbmsWithheld: usd("14.88"), balanceAfter: usd("439.98"), partial: true, reference: "CERT-RET-2026-77", paidAt: "2026-12-03T15:00:00.000Z" },
  "facturacion.reembolso.procesado.v1": { refundId: REF, creditNoteId: NC, creditNoteNumber: "NC-2026-000001", paymentId: PAY, accountId: A, company: "Cliente Demo SA", channel: "tarjeta", amount: usd("454.86"), status: "rechazado", error: "La pasarela no permite reembolsar esta transacción.", at: "2026-12-10T15:05:00.000Z" },
};

function p4(subject: string): Record<string, unknown> {
  return { ...(P4_SAMPLES[subject] as Record<string, unknown>) };
}

describe("Phase 4 catalogue", () => {
  it("facturacion had 11 events and the catalogue 66 at the end of Phase 4 (55 without the monitoreo events retired in Phase 8)", () => {
    const upToP4 = ALL_EVENTS.filter((e) => !AFTER_P4_SUBJECTS.includes(e.subject));
    expect(upToP4.filter((e) => e.producer === "facturacion")).toHaveLength(11);
    expect(upToP4).toHaveLength(66 - RETIRED_MONITOREO_P4);
    expect(new Set(upToP4.map((e) => e.subject)).size).toBe(66 - RETIRED_MONITOREO_P4);
  });

  it("the Phase-4 per-module counts are unchanged except facturacion (monitoreo retired)", () => {
    const count = (m: string) => ALL_EVENTS.filter((e) => e.producer === m && !AFTER_P4_SUBJECTS.includes(e.subject)).length;
    expect([count("catalogo"), count("ventas"), count("clientes"), count("mesa"), count("monitoreo"), count("notificaciones"), count("facturacion")]).toEqual([7, 11, 7, 16, 0, 3, 11]);
  });

  it("registers every facturacion definition under its subject", () => {
    expect(EVENTS_BY_SUBJECT.get("facturacion.factura.emitida.v1")).toBeDefined();
    expect(EVENTS_BY_SUBJECT.get(FacturaEmitida.subject)).toBe(FacturaEmitida);
    for (const ev of Object.values(facturacionEvents)) expect(EVENTS_BY_SUBJECT.get(ev.subject)).toBe(ev);
    expect(Object.values(facturacionEvents).map((e) => e.subject).filter((x) => !P5_NEW_SUBJECTS.includes(x) && !A2_NEW_SUBJECTS.includes(x) && !AVISO_SUBJECTS.includes(x)).sort()).toEqual([...P4_SUBJECTS].sort());
    expect(streamNameFor("facturacion")).toBe("VIJOR_FACTURACION");
  });

  it("has one P4 sample per new subject", () => {
    expect(Object.keys(P4_SAMPLES).sort()).toEqual([...P4_SUBJECTS].sort());
  });

  it.each(P4_SUBJECTS)("%s accepts its sample and keeps every field", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    expect(def).toBeDefined();
    const env = envelopeFor(subject, P4_SAMPLES[subject]);
    const r = def?.safeParse(env);
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success && r.data.payload).toEqual(P4_SAMPLES[subject]);
    expect(() => def?.parse(env)).not.toThrow();
  });

  it("FacturaEmitida carries negative combo and SLA-credit lines and qty 1 / 3", () => {
    const parsed = FacturaEmitida.parse(envelopeFor(FacturaEmitida.subject, P4_SAMPLES[FacturaEmitida.subject]));
    expect(parsed.payload.lines.map((l) => l.qty)).toEqual(["1", "1", "3", "1", "1"]);
    expect(parsed.payload.lines.filter((l) => l.amount.amount.startsWith("-")).map((l) => l.source)).toEqual(["combo", "credito_sla"]);
  });

  it("the other valid variants parse: first invoice with guarantee, manual charge, day-15 without service, credit note without refund", () => {
    const first = { ...p4(FacturaEmitida.subject), kind: "alta", firstInvoice: true, guaranteeUntil: "2026-12-31T05:00:00.000Z", charge: { mode: "manual" } };
    expect(parses(FacturaEmitida.subject, first)).toBe(true);
    const { suspensionAt: _s, ...noService } = p4(FacturaVencida.subject);
    expect(parses(FacturaVencida.subject, { ...noService, serviceInForce: false })).toBe(true);
    expect(parses(FacturaVencida.subject, { ...p4(FacturaVencida.subject), daysOverdue: 3 })).toBe(true);
    const { refund: _r, ...noRefund } = p4(NotaCreditoEmitida.subject);
    expect(parses(NotaCreditoEmitida.subject, { ...noRefund, reason: "credito_sla" })).toBe(true);
    expect(parses(CuentaReactivada.subject, { ...p4(CuentaReactivada.subject), reason: "manual" })).toBe(true);
    expect(parses(CobroFallido.subject, { ...p4(CobroFallido.subject), attempt: 4, final: true })).toBe(true);
  });

  it("the new enums are exactly the contract's", () => {
    expect(chargeModeSchema.options).toEqual(["automatico", "manual"]);
    expect(gatewaySchema.options).toEqual(["tarjeta", "ach", "yappy"]);
    expect(creditNoteReasonSchema.options).toEqual(["garantia", "terminacion", "ajuste", "credito_sla"]);
    expect(contractExitSchema.options).toEqual(["garantia", "no_renovacion", "anticipada", "salida_sla", "incumplimiento_proveedor"]);
  });
});

describe("Phase 4 negatives", () => {
  it('FacturaEmitida refuses number "FAC-26-1"', () => {
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), number: "FAC-26-1" })).toBe(false);
  });

  it("FacturaVencida refuses daysOverdue 5", () => {
    expect(parses(FacturaVencida.subject, { ...p4(FacturaVencida.subject), daysOverdue: 5 })).toBe(false);
  });

  it("money without 2 dp and a bare-string amount are refused", () => {
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), total: { amount: "10.5", currency: "USD" } })).toBe(false);
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), total: "10.50" })).toBe(false);
    expect(parses(FacturaPagada.subject, { ...p4(FacturaPagada.subject), amount: "454.86" })).toBe(false);
    expect(parses(PagoRegistrado.subject, { ...p4(PagoRegistrado.subject), feeEstimated: "0.00" })).toBe(false);
  });

  it('chargeMode "solicitud" is refused', () => {
    expect(chargeModeSchema.safeParse("solicitud").success).toBe(false);
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), charge: { mode: "solicitud" } })).toBe(false);
  });

  it('gateway "efectivo" is refused', () => {
    expect(parses(CobroFallido.subject, { ...p4(CobroFallido.subject), gateway: "efectivo" })).toBe(false);
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), charge: { mode: "automatico", gateway: "efectivo" } })).toBe(false);
  });

  it("CuentaSuspendida refuses an empty invoice list", () => {
    expect(parses(CuentaSuspendida.subject, { ...p4(CuentaSuspendida.subject), invoices: [] })).toBe(false);
  });

  it("a link whose url is not a URL is refused", () => {
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), link: { url: "factura/abc" } })).toBe(false);
    expect(parses(MedioPagoSolicitado.subject, { ...p4(MedioPagoSolicitado.subject), link: { url: "no es un enlace" } })).toBe(false);
  });

  it("other guards: credit-note number, line qty, line source, empty lines, refund status, payment kind, doc kind", () => {
    expect(parses(NotaCreditoEmitida.subject, { ...p4(NotaCreditoEmitida.subject), number: "NC-26-1" })).toBe(false);
    const line = { code: "plan:negocio", description: "Plan", qty: "1.5.0", unitPrice: usd("1.00"), amount: usd("1.00"), source: "plan" };
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), lines: [line] })).toBe(false);
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), lines: [{ ...line, qty: "1", source: "internet" }] })).toBe(false);
    expect(parses(FacturaEmitida.subject, { ...p4(FacturaEmitida.subject), lines: [] })).toBe(false);
    expect(parses(ReembolsoProcesado.subject, { ...p4(ReembolsoProcesado.subject), status: "pendiente" })).toBe(false);
    expect(parses(PagoRegistrado.subject, { ...p4(PagoRegistrado.subject), kind: "efectivo" })).toBe(false);
    expect(parses(DocumentoFiscalRechazado.subject, { ...p4(DocumentoFiscalRechazado.subject), docKind: "recibo" })).toBe(false);
    expect(parses(CuentaSuspendida.subject, { ...p4(CuentaSuspendida.subject), reason: "manual" })).toBe(false);
  });
});

describe("Phase 4 additive fields round-trip (old payloads still parse)", () => {
  const PHASE3_ACTIVADO = SAMPLES["clientes.contrato.activado.v1"] as Record<string, unknown>;
  const A1_CANCELADO = { accountId: A, contractId: T, kind: "soporte", cancelledAt: "2026-11-20T15:00:00.000Z", effectiveAt: "2026-12-01T05:00:00.000Z", withinGuarantee: true, reason: "No era lo que necesitábamos" };

  it("a Phase-3 clientes.contrato.activado without the P4 fields parses unchanged", () => {
    const r = ContratoActivado.safeParse(envelopeFor(ContratoActivado.subject, PHASE3_ACTIVADO));
    expect(r.success && r.data.payload).toEqual(PHASE3_ACTIVADO);
  });

  it("clientes.contrato.activado keeps priceTerms, termMonths, templateVersion and signedMonthlyTotal", () => {
    const payload = { ...PHASE3_ACTIVADO, kind: "soporte", planCode: "negocio", priceTerms: PRICE_TERMS, termMonths: 12, templateVersion: "2026-11-A1", signedMonthlyTotal: usd("401.25") };
    const parsed = ContratoActivado.parse(envelopeFor(ContratoActivado.subject, payload));
    expect(parsed.payload).toEqual(payload);
    expect(parses(ContratoActivado.subject, { ...payload, signedMonthlyTotal: "401.25" })).toBe(false);
    expect(parses(ContratoActivado.subject, { ...payload, priceTerms: { ...PRICE_TERMS, extraUserPrice: "20" } })).toBe(false);
  });

  it("an A1 clientes.contrato.cancelado parses unchanged; with exit, renewedCount and number it keeps them", () => {
    const r = ContratoCancelado.safeParse(envelopeFor(ContratoCancelado.subject, A1_CANCELADO));
    expect(r.success && r.data.payload).toEqual(A1_CANCELADO);
    const p4payload = { ...A1_CANCELADO, withinGuarantee: false, exit: "anticipada", renewedCount: 0, number: "CTR-2026-0010" };
    expect(ContratoCancelado.parse(envelopeFor(ContratoCancelado.subject, p4payload)).payload).toEqual(p4payload);
    expect(parses(ContratoCancelado.subject, { ...A1_CANCELADO, exit: "mora" })).toBe(false);
  });

  it("an A1 ventas.cotizacion.aceptada without extraVisit.unitPrice parses; with it keeps it", () => {
    const old = A1_SAMPLES["ventas.cotizacion.aceptada.v1"] as Record<string, unknown>;
    expect(CotizacionAceptada.parse(envelopeFor(CotizacionAceptada.subject, old)).payload).toEqual(old);
    const withPrice = { ...old, extraVisit: { ...EXTRA_VISIT, unitPrice: usd("40.00") } };
    expect(CotizacionAceptada.parse(envelopeFor(CotizacionAceptada.subject, withPrice)).payload).toEqual(withPrice);
    expect(extraVisitRefSchema.parse({ ...EXTRA_VISIT, unitPrice: usd("40.00") }).unitPrice).toEqual(usd("40.00"));
    expect(extraVisitRefSchema.safeParse({ ...EXTRA_VISIT, unitPrice: "40.00" }).success).toBe(false);
  });

  it("a notificaciones correlation keeps creditNoteId, setupId, paymentId and suspensionId", () => {
    const correlation = { accountId: A, invoiceId: INV, creditNoteId: NC, setupId: SET, paymentId: PAY, suspensionId: SUS };
    expect(correlationRefsSchema.parse(correlation)).toEqual(correlation);
    expect(correlationRefsSchema.parse({ accountId: A })).toEqual({ accountId: A });
    expect(correlationRefsSchema.safeParse({ creditNoteId: "nc-1" }).success).toBe(false);
  });
});

// ── Phase 5 (CONTRACT §3): access log, Microsoft 365, monthly report ─────────
const ACCESS_ID = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b50";
const CHANGE = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b51";
const REPORT = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b52";

/** One builder for the five `<module>.consulta.registrada` events (same payload). */
function accessSample(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    accessId: ACCESS_ID,
    accountId: A,
    actor: { kind: "staff", sub: "kc-user-123", name: "Ana Soporte", email: "ana@vijor.test", app: "erp" },
    resource: "ticket",
    resourceId: T,
    resourceLabel: "TK-2026-0042",
    action: "consulta",
    at: "2026-11-06T12:00:00.000Z",
    ...over,
  };
}

/** Phase 8: integraciones.consulta.registrada replaces the retired monitoreo consulta event (same payload). */
const CONSULTA_EVENTS = [ClientesConsultaRegistrada, MesaConsultaRegistrada, FacturacionConsultaRegistrada, IntegracionesConsultaRegistrada, NotificacionesConsultaRegistrada];

const M365_SAMPLE = {
  changeId: CHANGE,
  ticketId: T,
  accountId: A,
  company: "Cliente Demo SA",
  action: "alta",
  status: "aplicado",
  userPrincipalName: "ana.demo@clientedemo.onmicrosoft.com",
  displayName: "Ana Demo",
  requestedBy: { kind: "cliente", sub: "kc-portal-1", name: "Dueño Demo", app: "portal" },
  licensedUsers: 13,
  enabledUsers: 13,
  at: "2026-11-06T12:00:00.000Z",
  simulated: true,
};

const SUMMARY = {
  ticketsOpened: 4,
  ticketsResolved: 3,
  ticketsOpenAtEnd: 1,
  slaMetPercent: 100,
  visitsDone: 1,
  onsiteOnTimePercent: null,
  criticalAlerts: 1,
  linkOutages: 0,
  backupOkPercent: 96.7,
  devicesManaged: 12,
  invoicesIssued: 1,
  balanceDue: usd("401.25"),
  overdueBalance: usd("0.00"),
  m365LicensedUsers: null,
  vijorAccesses: 5,
};

const REPORT_SAMPLE = {
  reportId: REPORT,
  accountId: A,
  company: "Cliente Demo SA",
  period: "2026-10",
  periodLabel: "octubre de 2026",
  dueAt: "2026-11-01T13:00:00.000Z",
  generatedAt: "2026-11-01T13:00:05.000Z",
  late: false,
  pdfKey: "reportes/2026-10/abc.pdf",
  sha256: SHA,
  link: { url: `https://portal.vijornetworks.com/r/${REPORT}?token=${"c".repeat(48)}`, expiresAt: "2026-12-16T13:00:05.000Z" },
  portalUrl: "https://portal.vijornetworks.com",
  summary: SUMMARY,
  testData: true,
};

const REPORT_FAILED_SAMPLE = {
  reportId: REPORT,
  accountId: A,
  company: "Cliente Demo SA",
  period: "2026-10",
  attempts: 5,
  error: "gotenberg 503",
  at: "2026-11-01T15:00:00.000Z",
};

describe("Phase 5 catalogue", () => {
  it("knew 74 events at the end of Phase 5 (66 up to Phase 4 + 5 consulta.registrada + microsoft.usuario_cambiado + 2 reportes); 62 survive Phase 8", () => {
    const upToP5 = ALL_EVENTS.filter((e) => !P6_NEW_SUBJECTS.includes(e.subject) && !AFTER_P8_SUBJECTS.includes(e.subject));
    expect(upToP5).toHaveLength(74 - RETIRED_MONITOREO_P5);
    expect(new Set(upToP5.map((e) => e.subject)).size).toBe(74 - RETIRED_MONITOREO_P5);
    const count = (m: string) => upToP5.filter((e) => e.producer === m).length;
    expect([count("catalogo"), count("ventas"), count("clientes"), count("mesa"), count("monitoreo"), count("notificaciones"), count("facturacion"), count("reportes")]).toEqual([7, 11, 9, 17, 0, 4, 12, 2]);
    expect(Object.keys(clientesEvents)).toHaveLength(9 + 1); // Plan B: clientes.aviso.operacion
    // A2 added mesa.reclamo.aviso and facturacion.costo_operador.absorbido after Phase 8
    expect(Object.keys(mesaEvents)).toHaveLength(18 + O4_NEW_SUBJECTS.length); // O4: mesa.visita.formulario
    expect(Object.keys(facturacionEvents)).toHaveLength(13 + 1); // Plan B: facturacion.aviso.operacion
    expect(Object.values(notificacionesEvents).filter((e) => !P6_NEW_SUBJECTS.includes(e.subject) && !AFTER_P8_SUBJECTS.includes(e.subject))).toHaveLength(4);
    expect(Object.keys(reportesEvents)).toHaveLength(2);
    expect(streamNameFor("reportes")).toBe("VIJOR_REPORTES");
  });

  it("registers every new subject exactly once", () => {
    for (const subject of P5_NEW_SUBJECTS) expect(EVENTS_BY_SUBJECT.get(subject)).toBeDefined();
    expect(new Set(P5_NEW_SUBJECTS).size).toBe(7);
    expect(EVENTS_BY_SUBJECT.get(ReporteMensualGenerado.subject)).toBe(ReporteMensualGenerado);
    expect(EVENTS_BY_SUBJECT.get(MicrosoftUsuarioCambiado.subject)).toBe(MicrosoftUsuarioCambiado);
  });

  it("every subject matches <module>.<entity>.<event>.v<N> without digits in names (the M365 event is clientes.microsoft.*)", () => {
    for (const ev of ALL_EVENTS) expect(ev.subject).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+\.v\d+$/);
    expect(MicrosoftUsuarioCambiado.subject).toBe("clientes.microsoft.usuario_cambiado.v1");
  });

  it.each(CONSULTA_EVENTS.map((d) => d.subject))("%s accepts the shared access sample and keeps every field", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    const r = def?.safeParse(envelopeFor(subject, accessSample()));
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success && r.data.payload).toEqual(accessSample());
  });

  it("a portal reader (cliente, app portal) without name, e-mail, id or label parses; the resources include mensajes, visita and sla", () => {
    const portal = accessSample({ actor: { kind: "cliente", sub: "kc-portal-1", app: "portal" }, resource: "facturas", action: "descarga" });
    delete portal["resourceId"];
    delete portal["resourceLabel"];
    expect(parses(FacturacionConsultaRegistrada.subject, portal)).toBe(true);
    for (const resource of ["mensajes", "visita", "sla"]) expect(customerDataResourceSchema.safeParse(resource).success).toBe(true);
    expect(customerDataResourceSchema.options).toHaveLength(19);
    expect(accessActionSchema.options).toEqual(["consulta", "descarga", "cambio"]);
    expect(customerDataAccessSchema.safeParse(accessSample({ actor: { kind: "sistema", sub: "rmm", app: "api" } })).success).toBe(true);
  });

  it("microsoft.usuario_cambiado: aplicado alta, fallido with errorCode, staff baja from the ERP, without company", () => {
    expect(parses(MicrosoftUsuarioCambiado.subject, M365_SAMPLE)).toBe(true);
    expect(parses(MicrosoftUsuarioCambiado.subject, { ...M365_SAMPLE, status: "fallido", errorCode: "m365_no_disponible" })).toBe(true);
    expect(parses(MicrosoftUsuarioCambiado.subject, { ...M365_SAMPLE, action: "baja", requestedBy: { kind: "staff", sub: "kc-staff-1", app: "erp" }, licensedUsers: 12, enabledUsers: 12 })).toBe(true);
    const { company: _c, ...noCompany } = M365_SAMPLE;
    expect(parses(MicrosoftUsuarioCambiado.subject, noCompany)).toBe(true);
  });

  it("reporte_mensual.generado and .fallido accept their samples and keep every field", () => {
    const g = ReporteMensualGenerado.parse(envelopeFor(ReporteMensualGenerado.subject, REPORT_SAMPLE));
    expect(g.payload).toEqual(REPORT_SAMPLE);
    expect(g.producer).toBe("reportes");
    expect(ReporteMensualFallido.parse(envelopeFor(ReporteMensualFallido.subject, REPORT_FAILED_SAMPLE)).payload).toEqual(REPORT_FAILED_SAMPLE);
    const other = { ...SUMMARY, slaMetPercent: null, backupOkPercent: null, onsiteOnTimePercent: 50, m365LicensedUsers: 13 };
    expect(reportSummarySchema.parse(other)).toEqual(other);
  });

});

describe("Phase 5 negatives", () => {
  it.each(CONSULTA_EVENTS.map((d) => d.subject))("%s refuses resource contraseña, app web and a missing accountId", (subject) => {
    expect(parses(subject, accessSample({ resource: "contraseña" }))).toBe(false);
    expect(parses(subject, accessSample({ actor: { kind: "staff", sub: "x", app: "web" } }))).toBe(false);
    const { accountId: _a, ...noAccount } = accessSample();
    expect(parses(subject, noAccount)).toBe(false);
    expect(parses(subject, accessSample({ accountId: "not-a-uuid" }))).toBe(false);
    expect(parses(subject, accessSample({ action: "borrado" }))).toBe(false);
  });

  it("microsoft.usuario_cambiado strips an extra password key (Zod drops unknown keys) and refuses a bad UPN, action or app", () => {
    const parsed = MicrosoftUsuarioCambiado.parse(envelopeFor(MicrosoftUsuarioCambiado.subject, { ...M365_SAMPLE, password: "Secreta123!" }));
    expect(parsed.payload).not.toHaveProperty("password");
    expect(JSON.stringify(parsed)).not.toContain("Secreta123!");
    expect(parses(MicrosoftUsuarioCambiado.subject, { ...M365_SAMPLE, userPrincipalName: "ana.demo" })).toBe(false);
    expect(parses(MicrosoftUsuarioCambiado.subject, { ...M365_SAMPLE, action: "borrar" })).toBe(false);
    expect(parses(MicrosoftUsuarioCambiado.subject, { ...M365_SAMPLE, requestedBy: { kind: "cliente", sub: "x", app: "web" } })).toBe(false);
  });

  it("reporte_mensual.generado refuses a 63-char sha256, a bare-string balanceDue, slaMetPercent 101 and a missing overdueBalance", () => {
    expect(parses(ReporteMensualGenerado.subject, { ...REPORT_SAMPLE, sha256: "a".repeat(63) })).toBe(false);
    expect(parses(ReporteMensualGenerado.subject, { ...REPORT_SAMPLE, summary: { ...SUMMARY, balanceDue: "401.25" } })).toBe(false);
    expect(parses(ReporteMensualGenerado.subject, { ...REPORT_SAMPLE, summary: { ...SUMMARY, slaMetPercent: 101 } })).toBe(false);
    const { overdueBalance: _o, ...noOverdue } = SUMMARY;
    expect(parses(ReporteMensualGenerado.subject, { ...REPORT_SAMPLE, summary: noOverdue })).toBe(false);
    expect(parses(ReporteMensualGenerado.subject, { ...REPORT_SAMPLE, period: "2026-13" })).toBe(false);
    expect(parses(ReporteMensualFallido.subject, { ...REPORT_FAILED_SAMPLE, attempts: 0 })).toBe(false);
  });
});

describe("Phase 5 additive fields (older payloads still parse)", () => {
  it("every Phase-3, A1 and Phase-4 sample still parses", () => {
    for (const subject of PHASE3_SUBJECTS) expect(parses(subject, SAMPLES[subject])).toBe(true);
    for (const subject of A1_SUBJECTS) expect(parses(subject, A1_SAMPLES[subject])).toBe(true);
    for (const subject of P4_SUBJECTS) expect(parses(subject, P4_SAMPLES[subject])).toBe(true);
  });

  it("nota_credito.emitida parses without invoiceBalanceAfter (Phase 4) and keeps it when present", () => {
    const old = p4(NotaCreditoEmitida.subject);
    expect(old).not.toHaveProperty("invoiceBalanceAfter");
    expect(NotaCreditoEmitida.parse(envelopeFor(NotaCreditoEmitida.subject, old)).payload).toEqual(old);
    const withBalance = { ...old, invoiceBalanceAfter: usd("0.00") };
    expect(NotaCreditoEmitida.parse(envelopeFor(NotaCreditoEmitida.subject, withBalance)).payload).toEqual(withBalance);
    expect(parses(NotaCreditoEmitida.subject, { ...old, invoiceBalanceAfter: "0.00" })).toBe(false);
  });

  it("mensaje.enviado parses with and without correlation.reportId", () => {
    const msg = { messageId: CHANGE, channel: "email", to: "dueno@cliente.test", templateCode: "reporte_mensual", correlation: { accountId: A } };
    expect(parses(MensajeEnviado.subject, msg)).toBe(true);
    const withReport = { ...msg, correlation: { accountId: A, reportId: REPORT } };
    expect(MensajeEnviado.parse(envelopeFor(MensajeEnviado.subject, withReport)).payload).toEqual(withReport);
    expect(correlationRefsSchema.safeParse({ reportId: "r-1" }).success).toBe(false);
  });
});

// ── Phase 6 (CONTRACT §3): contabilidad, mercadeo, opt-out keyword, attribution ─
const SEND = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b60";
const CAMPAIGN = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b61";
const CONTACT_POINT = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b62";
const LEAD = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b63";

/** One valid payload per Phase-6 subject. */
const P6_SAMPLES: Record<string, unknown> = {
  "contabilidad.asiento.pendiente.v1": {
    sourceDocumentId: INV,
    businessKey: "factura:FAC-2026-000001",
    kind: "factura",
    documentNumber: "FAC-2026-000001",
    documentDate: "2026-12-01",
    code: "rol_sin_cuenta",
    missingRoles: ["itbms_por_pagar"],
    detail: "El rol itbms_por_pagar no tiene una cuenta activa en el catálogo.",
    at: "2026-12-01T12:01:00.000Z",
  },
  "contabilidad.periodo.cerrado.v1": {
    period: "2026-11",
    closedAt: "2026-12-05T15:00:00.000Z",
    closedBy: { sub: "kc-admin-1", name: "Administración Vijor" },
    entries: 42,
    debit: usd("12345.67"),
    credit: usd("12345.67"),
    closeCount: 1,
  },
  "contabilidad.periodo.reabierto.v1": {
    period: "2026-11",
    reopenedAt: "2026-12-06T15:00:00.000Z",
    reopenedBy: { sub: "kc-admin-1" },
    reason: "Falta registrar una nota de crédito de noviembre.",
  },
  "mercadeo.mensaje.solicitado.v1": {
    sendId: SEND,
    purpose: "promocional",
    channel: "email",
    to: "dueno@cliente.test",
    subject: "Tu oficina, siempre en línea",
    body: "Hola Ana, te contamos cómo cuidamos la red de tu oficina.",
    unsubscribeUrl: "https://portal.vijornetworks.com/preferencias/abc",
    campaignId: CAMPAIGN,
    correlation: { leadId: LEAD },
  },
  "mercadeo.consentimiento.cambiado.v1": {
    contactPointId: CONTACT_POINT,
    channel: "email",
    address: "dueno@cliente.test",
    status: "baja",
    source: "enlace_correo",
    at: "2026-12-02T15:00:00.000Z",
  },
  "notificaciones.preferencia.cambiada.v1": {
    messageId: "wamid.HBgLNTA3NjEyMzQ1NjcVAgASGBQzQUQ",
    channel: "whatsapp",
    address: "50761234567",
    keyword: "baja",
    optOut: true,
    forwardedToSupport: true,
    receivedAt: "2026-12-02T15:00:00.000Z",
    matchedAccountId: A,
  },
};

const P6_LEAD = {
  leadId: LEAD,
  source: "web",
  channel: "formulario_soporte",
  contact: { name: "Ana Pérez", phone: "50761234567", email: "ana@clientedemo.test" },
  need: "soporte",
  consent: true,
};

function p6(subject: string): Record<string, unknown> {
  return { ...(P6_SAMPLES[subject] as Record<string, unknown>) };
}

describe("Phase 6 catalogue", () => {
  it("knew 80 events at the end of Phase 6 (74 up to Phase 5 + contabilidad 3 + mercadeo 2 + notificaciones.preferencia.cambiada); 68 survive Phase 8", () => {
    const upToP6 = ALL_EVENTS.filter((e) => !AFTER_P8_SUBJECTS.includes(e.subject));
    expect(upToP6).toHaveLength(80 - RETIRED_MONITOREO_P5);
    const count = (m: string) => upToP6.filter((e) => e.producer === m).length;
    expect(
      [count("catalogo"), count("ventas"), count("clientes"), count("mesa"), count("monitoreo"), count("notificaciones"), count("facturacion"), count("reportes"), count("contabilidad"), count("mercadeo")],
    ).toEqual([7, 11, 9, 17, 0, 5, 12, 2, 3, 2]);
    expect(Object.values(notificacionesEvents).filter((e) => !AFTER_P8_SUBJECTS.includes(e.subject))).toHaveLength(5);
    expect(Object.keys(contabilidadEvents)).toEqual(["AsientoPendiente", "PeriodoCerrado", "PeriodoReabierto", "ContabilidadAvisoOperacion"]);
    expect(Object.keys(mercadeoEvents)).toEqual(["MensajeSolicitado", "ConsentimientoCambiado"]);
    expect(streamNameFor("contabilidad")).toBe("VIJOR_CONTABILIDAD");
    expect(streamNameFor("mercadeo")).toBe("VIJOR_MERCADEO");
  });

  it("registers the six new subjects exactly once, with their typed definitions", () => {
    expect(new Set(P6_NEW_SUBJECTS).size).toBe(6);
    const defs = [AsientoPendiente, PeriodoCerrado, PeriodoReabierto, MensajeSolicitado, ConsentimientoCambiado, PreferenciaCambiada];
    expect(defs.map((d) => d.subject).sort()).toEqual([...P6_NEW_SUBJECTS].sort());
    for (const d of defs) expect(EVENTS_BY_SUBJECT.get(d.subject)).toBe(d);
    expect(AsientoPendiente.producer).toBe("contabilidad");
    expect(MensajeSolicitado.producer).toBe("mercadeo");
    expect(PreferenciaCambiada.producer).toBe("notificaciones");
  });

  it("has one P6 sample per new subject", () => {
    expect(Object.keys(P6_SAMPLES).sort()).toEqual([...P6_NEW_SUBJECTS].sort());
  });

  it.each([...P6_NEW_SUBJECTS])("%s accepts its sample and keeps every field", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    expect(def).toBeDefined();
    const r = def?.safeParse(envelopeFor(subject, P6_SAMPLES[subject]));
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success && r.data.payload).toEqual(P6_SAMPLES[subject]);
  });

  it("the new enums are exactly the contract's", () => {
    expect(clickIdKindSchema.options).toEqual(["gclid", "fbclid", "msclkid"]);
    // A2 widened it with costo_operador (consumer-first: notificaciones before contabilidad)
    expect(accountingSourceKindSchema.options).toEqual(["factura", "pago", "nota_credito", "reembolso", "costo_operador"]);
    expect(pendingEntryCodeSchema.options).toEqual(["rol_sin_cuenta", "datos_invalidos", "descuadre", "documento_simulado", "factura_desconocida"]);
    expect(marketingPurposeSchema.options).toEqual(["seguimiento", "promocional"]);
    expect(consentStatusSchema.options).toEqual(["aceptado", "baja"]);
    expect(consentSourceSchema.options).toEqual(["staff", "whatsapp_palabra", "enlace_correo"]);
  });

  it("asiento.pendiente parses with code factura_desconocida (no number, no roles) and every other kind", () => {
    const { documentNumber: _n, missingRoles: _m, ...rest } = p6(AsientoPendiente.subject);
    const unknownInvoice = { ...rest, kind: "pago", businessKey: `pago:${PAY}`, code: "factura_desconocida", detail: "La factura del pago aún no llegó." };
    expect(AsientoPendiente.parse(envelopeFor(AsientoPendiente.subject, unknownInvoice)).payload).toEqual(unknownInvoice);
    for (const kind of ["factura", "pago", "nota_credito", "reembolso"]) expect(parses(AsientoPendiente.subject, { ...p6(AsientoPendiente.subject), kind })).toBe(true);
    for (const code of ["datos_invalidos", "descuadre", "documento_simulado"]) expect(parses(AsientoPendiente.subject, { ...p6(AsientoPendiente.subject), code })).toBe(true);
  });

  it("mensaje.solicitado: a WhatsApp follow-up with a Meta template and an account correlation parses", () => {
    const wa = {
      sendId: SEND,
      purpose: "seguimiento",
      channel: "whatsapp",
      to: "50761234567",
      body: "Hola Ana, ¿pudiste revisar la cotización que te enviamos?",
      waTemplate: { name: "vijor_seguimiento_1", language: "es", params: ["Ana"] },
      sequenceCode: "seguimiento_cotizacion",
      correlation: { leadId: LEAD, accountId: A },
    };
    expect(MensajeSolicitado.parse(envelopeFor(MensajeSolicitado.subject, wa)).payload).toEqual(wa);
    expect(parses(MensajeSolicitado.subject, { ...wa, correlation: {} })).toBe(true);
  });

  it("consentimiento.cambiado: a staff opt-in on WhatsApp and a keyword opt-out parse", () => {
    const optIn = { ...p6(ConsentimientoCambiado.subject), channel: "whatsapp", address: "50761234567", status: "aceptado", source: "staff" };
    expect(parses(ConsentimientoCambiado.subject, optIn)).toBe(true);
    expect(parses(ConsentimientoCambiado.subject, { ...optIn, status: "baja", source: "whatsapp_palabra" })).toBe(true);
  });

  it("preferencia.cambiada: STOP from a lead (not forwarded to support) parses", () => {
    const { matchedAccountId: _a, ...rest } = p6(PreferenciaCambiada.subject);
    const fromLead = { ...rest, keyword: "stop", forwardedToSupport: false, matchedLeadId: LEAD };
    expect(PreferenciaCambiada.parse(envelopeFor(PreferenciaCambiada.subject, fromLead)).payload).toEqual(fromLead);
  });

  it("a correlation keeps sendId; mensaje.enviado and .fallido carry it", () => {
    expect(correlationRefsSchema.parse({ leadId: LEAD, sendId: SEND })).toEqual({ leadId: LEAD, sendId: SEND });
    const sent = { messageId: CHANGE, channel: "email", to: "dueno@cliente.test", correlation: { leadId: LEAD, sendId: SEND } };
    expect(MensajeEnviado.parse(envelopeFor(MensajeEnviado.subject, sent)).payload).toEqual(sent);
    const failed = { messageId: CHANGE, channel: "whatsapp", to: "50761234567", error: "suprimido", correlation: { sendId: SEND } };
    expect(MensajeFallido.parse(envelopeFor(MensajeFallido.subject, failed)).payload).toEqual(failed);
  });

  it("the event files keep their import rules: ventas imports no module file, notificaciones never imports mercadeo, mercadeo only notificaciones", () => {
    const importsOf = (file: string) =>
      [...readFileSync(new URL(`./${file}`, import.meta.url), "utf8").matchAll(/^import\s.*from\s+"([^"]+)";/gm)].map((m) => m[1]);
    expect(importsOf("ventas.ts").sort()).toEqual(["./envelope.js", "zod"]);
    expect(importsOf("notificaciones.ts")).not.toContain("./mercadeo.js");
    expect(importsOf("mercadeo.ts").sort()).toEqual(["./envelope.js", "./notificaciones.js", "zod"]);
    expect(importsOf("contabilidad.ts").sort()).toEqual(["./envelope.js", "zod"]);
    expect(importsOf("integraciones.ts").sort()).toEqual(["./common.js", "./envelope.js", "zod"]);
  });
});

describe("Phase 6 attribution (ventas.lead.creado)", () => {
  it("a lead with firstTouch and clickIdKind parses and keeps every field", () => {
    const firstTouch: Touch = { source: "google", medium: "cpc", campaign: "soporte_pyme", term: "soporte ti panama", landingPath: "/soporte", clickIdKind: "gclid", at: "2026-11-01T14:00:00.000Z" };
    const attribution: Attribution = { source: "facebook", medium: "social", campaign: "otono", referrer: "https://l.facebook.com/", landingPath: "/", clickIdKind: "fbclid", at: "2026-11-05T14:00:00.000Z", firstTouch };
    const payload = { ...P6_LEAD, attribution };
    expect(LeadCreado.parse(envelopeFor(LeadCreado.subject, payload)).payload).toEqual(payload);
    expect(touchSchema.parse(firstTouch)).toEqual(firstTouch);
    expect(attributionSchema.parse({ firstTouch: {} })).toEqual({ firstTouch: {} });
  });

  it("Phase-5 lead.creado payloads (flat attribution only, and none) still parse and round-trip", () => {
    const flat = { ...P6_LEAD, attribution: { source: "google", medium: "organic", referrer: "https://www.google.com/", landingPath: "/soporte" } };
    expect(LeadCreado.parse(envelopeFor(LeadCreado.subject, flat)).payload).toEqual(flat);
    expect(LeadCreado.parse(envelopeFor(LeadCreado.subject, P6_LEAD)).payload).toEqual(P6_LEAD);
  });

  it('clickIdKind "otro" is refused (flat and in firstTouch); a click id value is never carried', () => {
    expect(parses(LeadCreado.subject, { ...P6_LEAD, attribution: { clickIdKind: "otro" } })).toBe(false);
    expect(parses(LeadCreado.subject, { ...P6_LEAD, attribution: { firstTouch: { clickIdKind: "otro" } } })).toBe(false);
    const parsed = LeadCreado.parse(envelopeFor(LeadCreado.subject, { ...P6_LEAD, attribution: { clickIdKind: "gclid", gclid: "Cj0KCQiA-secret" } }));
    expect(parsed.payload.attribution).toEqual({ clickIdKind: "gclid" });
  });

  it("touch limits and dates are enforced", () => {
    expect(touchSchema.safeParse({ source: "x".repeat(201) }).success).toBe(false);
    expect(touchSchema.safeParse({ referrer: "x".repeat(501) }).success).toBe(false);
    expect(touchSchema.safeParse({ at: "ayer" }).success).toBe(false);
    expect(parses(LeadCreado.subject, { ...P6_LEAD, attribution: { at: "2026-11-05" } })).toBe(false);
  });
});

describe("Phase 6 negatives", () => {
  it("a correlation.sendId that is not a UUID is refused", () => {
    expect(correlationRefsSchema.safeParse({ sendId: "envio-1" }).success).toBe(false);
    const sent = { messageId: CHANGE, channel: "email", to: "dueno@cliente.test", correlation: { sendId: "envio-1" } };
    expect(parses(MensajeEnviado.subject, sent)).toBe(false);
  });

  it('mensaje.solicitado refuses waTemplate.name "Vijor Seguimiento", more than 10 params, channel sms and purpose newsletter', () => {
    const base6 = p6(MensajeSolicitado.subject);
    expect(parses(MensajeSolicitado.subject, { ...base6, channel: "whatsapp", to: "50761234567", waTemplate: { name: "Vijor Seguimiento", language: "es", params: [] } })).toBe(false);
    expect(parses(MensajeSolicitado.subject, { ...base6, waTemplate: { name: "vijor_x", language: "es", params: Array.from({ length: 11 }, () => "p") } })).toBe(false);
    expect(parses(MensajeSolicitado.subject, { ...base6, channel: "sms" })).toBe(false);
    expect(parses(MensajeSolicitado.subject, { ...base6, purpose: "newsletter" })).toBe(false);
    expect(parses(MensajeSolicitado.subject, { ...base6, unsubscribeUrl: "preferencias/abc" })).toBe(false);
    const { correlation: _c, ...noCorrelation } = base6;
    expect(parses(MensajeSolicitado.subject, noCorrelation)).toBe(false);
  });

  it("periodo.reabierto refuses a 9-character reason; periodo.cerrado refuses bare-string money, period 2026-13 and closeCount 0", () => {
    expect(parses(PeriodoReabierto.subject, { ...p6(PeriodoReabierto.subject), reason: "123456789" })).toBe(false);
    expect(parses(PeriodoReabierto.subject, { ...p6(PeriodoReabierto.subject), reason: "1234567890" })).toBe(true);
    expect(parses(PeriodoReabierto.subject, { ...p6(PeriodoReabierto.subject), reopenedBy: { sub: "" } })).toBe(false);
    expect(parses(PeriodoCerrado.subject, { ...p6(PeriodoCerrado.subject), debit: "12345.67" })).toBe(false);
    expect(parses(PeriodoCerrado.subject, { ...p6(PeriodoCerrado.subject), period: "2026-13" })).toBe(false);
    expect(parses(PeriodoCerrado.subject, { ...p6(PeriodoCerrado.subject), closeCount: 0 })).toBe(false);
    expect(accountingActorSchema.safeParse({ sub: "x".repeat(121) }).success).toBe(false);
  });

  it("preferencia.cambiada refuses optOut false, a missing forwardedToSupport, keyword alto and channel email", () => {
    expect(parses(PreferenciaCambiada.subject, { ...p6(PreferenciaCambiada.subject), optOut: false })).toBe(false);
    const { forwardedToSupport: _f, ...noForward } = p6(PreferenciaCambiada.subject);
    expect(parses(PreferenciaCambiada.subject, noForward)).toBe(false);
    expect(parses(PreferenciaCambiada.subject, { ...p6(PreferenciaCambiada.subject), keyword: "alto" })).toBe(false);
    expect(parses(PreferenciaCambiada.subject, { ...p6(PreferenciaCambiada.subject), channel: "email" })).toBe(false);
  });

  it("asiento.pendiente refuses an unknown code or kind, a non-ISO date and more than 30 missing roles", () => {
    expect(parses(AsientoPendiente.subject, { ...p6(AsientoPendiente.subject), code: "otro" })).toBe(false);
    expect(parses(AsientoPendiente.subject, { ...p6(AsientoPendiente.subject), kind: "recibo" })).toBe(false);
    expect(parses(AsientoPendiente.subject, { ...p6(AsientoPendiente.subject), documentDate: "01/12/2026" })).toBe(false);
    expect(parses(AsientoPendiente.subject, { ...p6(AsientoPendiente.subject), missingRoles: Array.from({ length: 31 }, (_, i) => `rol_${i}`) })).toBe(false);
  });

  it("consentimiento.cambiado refuses status pendiente and source formulario", () => {
    expect(parses(ConsentimientoCambiado.subject, { ...p6(ConsentimientoCambiado.subject), status: "pendiente" })).toBe(false);
    expect(parses(ConsentimientoCambiado.subject, { ...p6(ConsentimientoCambiado.subject), source: "formulario" })).toBe(false);
  });
});

describe("Phase 6 additive fields (older payloads still parse)", () => {
  it("every Phase-3, A1, Phase-4 and Phase-5 sample still parses", () => {
    for (const subject of PHASE3_SUBJECTS) expect(parses(subject, SAMPLES[subject])).toBe(true);
    for (const subject of A1_SUBJECTS) expect(parses(subject, A1_SAMPLES[subject])).toBe(true);
    for (const subject of P4_SUBJECTS) expect(parses(subject, P4_SAMPLES[subject])).toBe(true);
    for (const def of CONSULTA_EVENTS) expect(parses(def.subject, accessSample())).toBe(true);
    expect(parses(MicrosoftUsuarioCambiado.subject, M365_SAMPLE)).toBe(true);
    expect(parses(ReporteMensualGenerado.subject, REPORT_SAMPLE)).toBe(true);
    expect(parses(ReporteMensualFallido.subject, REPORT_FAILED_SAMPLE)).toBe(true);
  });

  it("whatsapp.recibido keeps its payload (BAJA from a customer is still published there)", () => {
    const msg = { messageId: "wamid.1", conversationId: T, from: "50761234567", text: "BAJA", receivedAt: "2026-12-02T15:00:00.000Z", matchedAccountId: A };
    expect(WhatsappRecibido.parse(envelopeFor(WhatsappRecibido.subject, msg)).payload).toEqual(msg);
  });
});

// ── Phase 8 (CONTRACT §2, ADR-0016): ERP puro — monitoreo retired, integraciones (Vijor NetOps) added ─────────────
const TICKET8 = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b80";
const SITE8 = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b81";

/** One valid payload per Phase-8 subject. */
const P8_SAMPLES: Record<string, unknown> = {
  "integraciones.ticket.solicitado.v1": {
    ticketId: TICKET8,
    externalId: "inc-7781",
    source: "netops",
    accountId: A,
    siteId: SITE8,
    siteName: "Sede principal",
    kind: "link_down",
    kindRaw: "link_down",
    severity: "critical",
    title: "Enlace caído en Sede principal",
    detail: "Sin respuesta del router de borde desde las 10:00.",
    startedAt: "2026-11-12T15:00:00.000Z",
    receivedAt: "2026-11-12T15:02:00.000Z",
    links: [{ label: "Ver en Vijor NetOps", url: "https://netops.vijornetworks.com/incidents/inc-7781" }],
    simulated: true,
  },
  "integraciones.ticket.actualizado.v1": {
    ticketId: TICKET8,
    externalId: "inc-7781",
    action: "resuelto",
    at: "2026-11-12T15:42:00.000Z",
    note: "El enlace volvió a responder.",
    resolution: { resolvedAt: "2026-11-12T15:42:00.000Z", durationMin: 42, cause: "Corte del operador", rfoUrl: "https://netops.vijornetworks.com/rfo/inc-7781" },
    simulated: true,
  },
  "integraciones.uso.mensual.v1": {
    accountId: A,
    period: "2026-10",
    usersCounted: 30,
    devicesCounted: 12,
    servers: 1,
    detailUrl: "https://netops.vijornetworks.com/usage/2026-10",
    revision: 1,
    receivedAt: "2026-11-01T11:00:00.000Z",
    simulated: true,
  },
  "integraciones.acceso.registrado.v1": {
    accessId: "netops:acc-991",
    accountId: A,
    at: "2026-11-12T16:00:00.000Z",
    technicianId: "tecnico@vijor.test",
    technicianName: "Técnico Vijor",
    device: "SRV-FILES01",
    action: "sesion_remota",
    actionRaw: "remote_session",
    simulated: true,
  },
  "integraciones.informe_tecnico.publicado.v1": {
    accountId: A,
    period: "2026-10",
    url: "https://netops.vijornetworks.com/reports/2026-10/abc",
    publishedAt: "2026-11-01T12:00:00.000Z",
    simulated: true,
  },
  "integraciones.consulta.registrada.v1": {
    accessId: ACCESS_ID,
    accountId: A,
    actor: { kind: "staff", sub: "kc-user-123", name: "Ana Soporte", email: "ana@vijor.test", app: "erp" },
    resource: "monitoreo",
    resourceLabel: "Cliente Demo SA",
    action: "consulta",
    at: "2026-11-12T16:00:00.000Z",
  },
};

function p8(subject: string): Record<string, unknown> {
  return { ...(P8_SAMPLES[subject] as Record<string, unknown>) };
}

describe("inbound e-mail (info@)", () => {
  it("adds notificaciones.correo.recibido: 77 events, 6 of notificaciones", () => {
    expect(ALL_EVENTS.filter((e) => !A4_NEW_SUBJECTS.includes(e.subject) && !O4_NEW_SUBJECTS.includes(e.subject) && !PLAN_A_SUBJECTS.includes(e.subject) && !AVISO_SUBJECTS.includes(e.subject))).toHaveLength(77);
    expect(Object.keys(notificacionesEvents)).toHaveLength(6);
    expect(EVENTS_BY_SUBJECT.has("notificaciones.correo.recibido.v1")).toBe(true);
  });
});

describe("Phase 8 catalogue", () => {
  it("knows 76 events: 80 − 12 monitoreo + 6 integraciones + 2 of A2 (costo_operador.absorbido, reclamo.aviso), with the per-module table", () => {
    const upToA2 = ALL_EVENTS.filter((e) => !CORREO_NEW_SUBJECTS.includes(e.subject) && !A4_NEW_SUBJECTS.includes(e.subject) && !O4_NEW_SUBJECTS.includes(e.subject) && !PLAN_A_SUBJECTS.includes(e.subject) && !AVISO_SUBJECTS.includes(e.subject));
    expect(upToA2).toHaveLength(76);
    expect(EVENTS_BY_SUBJECT.size).toBe(76 + CORREO_NEW_SUBJECTS.length + A4_NEW_SUBJECTS.length + O4_NEW_SUBJECTS.length + PLAN_A_SUBJECTS.length + AVISO_SUBJECTS.length);
    const count = (m: string) => upToA2.filter((e) => e.producer === m).length;
    const table = {
      catalogo: count("catalogo"),
      ventas: count("ventas"),
      clientes: count("clientes"),
      mesa: count("mesa"),
      notificaciones: count("notificaciones"),
      facturacion: count("facturacion"),
      reportes: count("reportes"),
      contabilidad: count("contabilidad"),
      mercadeo: count("mercadeo"),
      integraciones: count("integraciones"),
      monitoreo: count("monitoreo"),
    };
    expect(table).toEqual({ catalogo: 7, ventas: 11, clientes: 9, mesa: 18, notificaciones: 5, facturacion: 13, reportes: 2, contabilidad: 3, mercadeo: 2, integraciones: 6, monitoreo: 0 });
    expect(Object.keys(catalogoEvents)).toHaveLength(7 + A4_NEW_SUBJECTS.length);
    expect(Object.keys(ventasEvents)).toHaveLength(11 + PLAN_A_SUBJECTS.length);
    expect(Object.keys(integracionesEvents)).toEqual([
      "IntegracionTicketSolicitado",
      "IntegracionTicketActualizado",
      "IntegracionUsoMensual",
      "IntegracionAccesoRegistrado",
      "IntegracionInformeTecnicoPublicado",
      "IntegracionesConsultaRegistrada",
    ]);
  });

  it("no subject starts with the retired monitoreo module", () => {
    const retired = ["monitoreo", "alerta", "critica", "v1"].join(".");
    expect(ALL_EVENTS.filter((e) => e.subject.startsWith(`${"monitoreo"}.`))).toEqual([]);
    expect(EVENTS_BY_SUBJECT.has(retired)).toBe(false);
  });

  it("integraciones has its own stream and registers its six subjects with their typed definitions", () => {
    expect(streamNameFor("integraciones")).toBe("VIJOR_INTEGRACIONES");
    const defs = [IntegracionTicketSolicitado, IntegracionTicketActualizado, IntegracionUsoMensual, IntegracionAccesoRegistrado, IntegracionInformeTecnicoPublicado, IntegracionesConsultaRegistrada];
    expect(defs.map((d) => d.subject).sort()).toEqual([...P8_NEW_SUBJECTS].sort());
    for (const d of defs) {
      expect(EVENTS_BY_SUBJECT.get(d.subject)).toBe(d);
      expect(d.producer).toBe("integraciones");
    }
    expect(MODULES).toContain("integraciones");
  });

  it("has one P8 sample per new subject", () => {
    expect(Object.keys(P8_SAMPLES).sort()).toEqual([...P8_NEW_SUBJECTS].sort());
  });

  it.each([...P8_NEW_SUBJECTS])("%s accepts its sample and keeps every field", (subject) => {
    const def = EVENTS_BY_SUBJECT.get(subject);
    expect(def).toBeDefined();
    const r = def?.safeParse(envelopeFor(subject, P8_SAMPLES[subject]));
    expect(r && !r.success ? r.error.issues : []).toEqual([]);
    expect(r?.success && r.data.payload).toEqual(P8_SAMPLES[subject]);
  });

  it("the new enums are exactly the contract's", () => {
    expect(netopsTicketKindSchema.options).toEqual(["link_down", "device_alert", "backup_failed", "config_backup_failed", "security_alert", "other"]);
    expect(netopsSeveritySchema.options).toEqual(["critical", "high", "warning", "info"]);
    expect(remoteAccessActionSchema.options).toEqual(["sesion_remota", "comando", "script", "otro"]);
    expect(netopsTicketUpdateActionSchema.options).toEqual(["nota", "resuelto", "reclamo_operador"]);
  });

  it("the other valid variants parse: minimal ticket request, note and carrier claim updates, delivery-id access, no detailUrl", () => {
    const { siteId: _s, siteName: _n, detail: _d, ...minimal } = p8(IntegracionTicketSolicitado.subject);
    expect(parses(IntegracionTicketSolicitado.subject, { ...minimal, kind: "other", kindRaw: "printer_toner", severity: "info", links: [] })).toBe(true);
    const { resolution: _r, ...note } = p8(IntegracionTicketActualizado.subject);
    expect(parses(IntegracionTicketActualizado.subject, { ...note, action: "nota" })).toBe(true);
    expect(parses(IntegracionTicketActualizado.subject, { ...note, action: "reclamo_operador", claim: { claimNumber: "RCL-2026-5544", creditRequested: true, siteId: SITE8 } })).toBe(true);
    expect(parses(IntegracionAccesoRegistrado.subject, { ...p8(IntegracionAccesoRegistrado.subject), accessId: "netops-delivery:d-123" })).toBe(true);
    const { detailUrl: _u, ...noDetail } = p8(IntegracionUsoMensual.subject);
    expect(parses(IntegracionUsoMensual.subject, { ...noDetail, revision: 2 })).toBe(true);
  });

  it("clientes.usuarios.actualizados accepts netops_count (and the historical rmm_count, manual) and refuses rmm", () => {
    const base8 = SAMPLES[UsuariosActualizados.subject] as Record<string, unknown>;
    for (const source of ["netops_count", "rmm_count", "manual"]) expect(parses(UsuariosActualizados.subject, { ...base8, source })).toBe(true);
    expect(parses(UsuariosActualizados.subject, { ...base8, source: "rmm" })).toBe(false);
  });

  it("reporte_mensual.generado parses with and without technicalReport (v1 kept) and keeps it", () => {
    expect(ReporteMensualGenerado.parse(envelopeFor(ReporteMensualGenerado.subject, REPORT_SAMPLE)).payload).toEqual(REPORT_SAMPLE);
    const withTech = { ...REPORT_SAMPLE, summary: { ...SUMMARY, backupOkPercent: null }, technicalReport: { url: "https://netops.vijornetworks.com/reports/2026-10/abc", period: "2026-10" } };
    expect(ReporteMensualGenerado.parse(envelopeFor(ReporteMensualGenerado.subject, withTech)).payload).toEqual(withTech);
    expect(ReporteMensualGenerado.version).toBe(1);
    expect(parses(ReporteMensualGenerado.subject, { ...withTech, technicalReport: { url: "no-url", period: "2026-10" } })).toBe(false);
  });

  it("an envelope whose producer is the historical monitoreo still parses (stored dead letters, DLQ replay)", () => {
    const r = envelopeBaseSchema.safeParse({ ...base, type: ["monitoreo", "alerta", "critica"].join("."), version: 1, producer: "monitoreo" });
    expect(r.success).toBe(true);
    expect(MODULES).toContain("monitoreo");
    expect(envelopeBaseSchema.safeParse({ ...base, type: "x.y.z", version: 1, producer: "netops" }).success).toBe(false);
  });

  it("CuentaSuspendida names integraciones (not monitoreo) among the modules that honour it", () => {
    expect(CuentaSuspendida.description).toContain("mesa, integraciones and notificaciones honour it");
  });
});

describe("Phase 8 negatives", () => {
  it("ticket.solicitado refuses kind caida, severity urgent, 11 links, a 201-char title and a source other than netops", () => {
    const s = p8(IntegracionTicketSolicitado.subject);
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, kind: "caida" })).toBe(false);
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, severity: "urgent" })).toBe(false);
    const link = { label: "x", url: "https://netops.vijornetworks.com/x" };
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, links: Array.from({ length: 11 }, () => link) })).toBe(false);
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, links: Array.from({ length: 10 }, () => link) })).toBe(true);
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, title: "x".repeat(201) })).toBe(false);
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, title: "x".repeat(200) })).toBe(true);
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, source: "rmm" })).toBe(false);
    expect(parses(IntegracionTicketSolicitado.subject, { ...s, ticketId: "inc-1" })).toBe(false);
  });

  it("uso.mensual refuses usersCounted -1, revision 0 and period 2026-13", () => {
    const s = p8(IntegracionUsoMensual.subject);
    expect(parses(IntegracionUsoMensual.subject, { ...s, usersCounted: -1 })).toBe(false);
    expect(parses(IntegracionUsoMensual.subject, { ...s, revision: 0 })).toBe(false);
    expect(parses(IntegracionUsoMensual.subject, { ...s, period: "2026-13" })).toBe(false);
    expect(parses(IntegracionUsoMensual.subject, { ...s, devicesCounted: 1.5 })).toBe(false);
  });

  it("acceso.registrado refuses action ssh", () => {
    expect(parses(IntegracionAccesoRegistrado.subject, { ...p8(IntegracionAccesoRegistrado.subject), action: "ssh" })).toBe(false);
  });

  it("informe_tecnico.publicado refuses url no-url", () => {
    expect(parses(IntegracionInformeTecnicoPublicado.subject, { ...p8(IntegracionInformeTecnicoPublicado.subject), url: "no-url" })).toBe(false);
  });

  it("ticket.actualizado refuses action cerrado and an empty note", () => {
    expect(parses(IntegracionTicketActualizado.subject, { ...p8(IntegracionTicketActualizado.subject), action: "cerrado" })).toBe(false);
    expect(parses(IntegracionTicketActualizado.subject, { ...p8(IntegracionTicketActualizado.subject), note: "" })).toBe(false);
  });

  it("consulta.registrada refuses resource contraseña like every other access event", () => {
    expect(parses(IntegracionesConsultaRegistrada.subject, { ...p8(IntegracionesConsultaRegistrada.subject), resource: "contraseña" })).toBe(false);
  });
});

describe("Phase 8 additive fields (older payloads still parse)", () => {
  it("every surviving Phase-3, A1, Phase-4, Phase-5 and Phase-6 sample still parses", () => {
    for (const subject of PHASE3_SUBJECTS) expect(parses(subject, SAMPLES[subject])).toBe(true);
    for (const subject of A1_SUBJECTS) expect(parses(subject, A1_SAMPLES[subject])).toBe(true);
    for (const subject of P4_SUBJECTS) expect(parses(subject, P4_SAMPLES[subject])).toBe(true);
    for (const def of CONSULTA_EVENTS) expect(parses(def.subject, accessSample())).toBe(true);
    for (const subject of P6_NEW_SUBJECTS) expect(parses(subject, P6_SAMPLES[subject])).toBe(true);
    expect(parses(MicrosoftUsuarioCambiado.subject, M365_SAMPLE)).toBe(true);
    expect(parses(ReporteMensualFallido.subject, REPORT_FAILED_SAMPLE)).toBe(true);
  });

  it("the access-log resource value monitoreo is kept (label of integration data)", () => {
    expect(customerDataResourceSchema.safeParse("monitoreo").success).toBe(true);
  });
});
describe("A3: other products and services (ADR-0017)", () => {
  const item = { kind: "computadoras", description: "Laptop de 14 pulgadas con Windows 11 Pro", qty: 2, unitPrice: "899.00", billing: "unico" };
  const monthly = { kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" };

  it("priceTerms.items is optional, keeps every field and survives ContratoFirmado and ContratoActivado", () => {
    const terms = { ...PRICE_TERMS, items: [item, monthly] };
    expect(priceTermsSchema.parse(terms).items).toEqual([item, monthly]);
    expect(priceTermsSchema.parse(PRICE_TERMS).items).toBeUndefined();
    expect(parses(ContratoFirmado.subject, { ...a1(ContratoFirmado.subject), priceTerms: terms })).toBe(true);
    const activado = { ...(SAMPLES["clientes.contrato.activado.v1"] as Record<string, unknown>), kind: "productos", planCode: ITEMS_PLAN_CODE, planName: ITEMS_PLAN_NAME, users: 0, visitsIncluded: 0, sites: [], priceTerms: terms };
    expect(parses(ContratoActivado.subject, activado)).toBe(true);
  });

  it("an items-only snapshot has neither a support plan nor Conecta", () => {
    const only = { pricedAt: "2026-11-21T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", items: [item] };
    expect(priceTermsSchema.safeParse(only).success).toBe(true);
    expect(parses(ContratoFirmado.subject, { ...a1(ContratoFirmado.subject), planCode: ITEMS_PLAN_CODE, planName: ITEMS_PLAN_NAME, users: 1, visitsIncluded: 0, priceTerms: only })).toBe(true);
  });

  it("refuses an unknown kind or billing, an empty description, a zero quantity, a price without 2 dp and more than 50 lines", () => {
    const bad = (x: Record<string, unknown>) => priceTermsSchema.safeParse({ ...PRICE_TERMS, items: [{ ...item, ...x }] }).success;
    expect(bad({ kind: "telefonos" })).toBe(false);
    expect(bad({ billing: "anual" })).toBe(false);
    expect(bad({ description: "" })).toBe(false);
    expect(bad({ description: "x".repeat(201) })).toBe(false);
    expect(bad({ qty: 0 })).toBe(false);
    expect(bad({ qty: 1.5 })).toBe(false);
    expect(bad({ unitPrice: "899" })).toBe(false);
    expect(bad({ unitPrice: "-1.00" })).toBe(false);
    expect(priceTermsSchema.safeParse({ ...PRICE_TERMS, items: Array.from({ length: MAX_ITEMS }, () => item) }).success).toBe(true);
    expect(priceTermsSchema.safeParse({ ...PRICE_TERMS, items: Array.from({ length: MAX_ITEMS + 1 }, () => item) }).success).toBe(false);
  });

  it("six kinds with their Spanish labels; line code and description helpers", () => {
    expect([...ITEM_KINDS]).toEqual(["computadoras", "impresoras", "redes", "camaras", "licencias", "proyecto"]);
    expect(ITEM_KIND_LABEL.redes).toBe("Redes y wifi");
    expect(ITEM_KIND_LABEL.licencias).toBe("Microsoft 365 y licencias");
    for (const k of ITEM_KINDS) expect(itemLineCode(k).length).toBeLessThanOrEqual(40);
    expect(itemLineCode("camaras")).toBe("producto_camaras");
    expect(itemLineDescription({ kind: "proyecto", description: "  Cableado de 12 puntos  " })).toBe("Otros: Cableado de 12 puntos");
    // the longest description still fits an invoice line (300)
    const longest = Math.max(...ITEM_KINDS.map((k) => itemLineDescription({ kind: k, description: "x".repeat(200) }).length));
    expect(longest).toBeLessThanOrEqual(300 - " — diciembre de 2026 (prorrateo: 30 de 31 días)".length);
  });

  it("contract kind productos and invoice line source productos are accepted (additive widening, v1 kept)", () => {
    expect(contractKindSchema.options.slice(0, 3)).toEqual(["soporte", "internet", "productos"]);
    expect(invoiceLineSourceSchema.options.at(-2)).toBe("productos");
    expect(invoiceLineSourceSchema.options.slice(0, -2)).toEqual(["plan", "usuarios_contratados", "usuarios_conteo", "conecta", "combo", "instalacion", "visita_extra", "credito_sla", "terminacion"]);
    const cancelado = { accountId: A, contractId: T, kind: "productos", cancelledAt: "2026-12-01T15:00:00.000Z", effectiveAt: "2027-01-01T05:00:00.000Z", withinGuarantee: false, exit: "anticipada", number: "CON-2026-0010" };
    expect(parses(ContratoCancelado.subject, cancelado)).toBe(true);
    expect(parses(ContratoPorVencer.subject, { ...a1(ContratoPorVencer.subject), kind: "productos" })).toBe(true);
    const inv = P4_SAMPLES[FacturaEmitida.subject] as { lines: unknown[] };
    const line = { code: "producto_computadoras", description: "Computadoras: Laptop de 14 pulgadas con Windows 11 Pro", qty: "2", unitPrice: usd("899.00"), amount: usd("1798.00"), source: "productos" };
    expect(parses(FacturaEmitida.subject, { ...inv, lines: [...inv.lines, line] })).toBe(true);
    expect(parses(FacturaEmitida.subject, { ...inv, lines: [{ ...line, source: "equipos" }] })).toBe(false);
  });
});
describe("A4: services 2027 (Phase 9, ADR-0018)", () => {
  const blockOf = (subtotal: string, itbms: string, total: string) => ({ subtotal, discount: "0.00", taxable: subtotal, itbms, total });
  const services = {
    sites: 1,
    users: 8,
    usesOwnInternet: true,
    lines: [
      { code: "vigilado", description: "Internet vigilado — sede 1", chargeType: "mrc", unit: "sede", qty: 1, unitPrice: "25.00", lineTotal: "25.00", site: 1 },
      { code: "internet_vijor", description: "Internet Vijor — sede 1 (segundo enlace)", chargeType: "mrc", unit: "enlace", qty: 1, unitPrice: "47.25", lineTotal: "47.25", site: 1, link: { role: "segundo", carrier: "Operador X" } },
      { code: "instalacion", description: "Instalación con equipo incluido — sede 1", chargeType: "nrc", unit: "sede", qty: 1, unitPrice: "125.00", lineTotal: "125.00", site: 1 },
    ],
    nrc: blockOf("125.00", "8.75", "133.75"),
    mrc: blockOf("72.25", "5.06", "77.31"),
    firstPayment: "211.06",
    contractValue: "1061.47",
    termMonths: 12,
    earlyCancellationFee: "150.00",
  };

  it("priceTerms.services is optional and survives ContratoFirmado with planCode servicios", () => {
    const terms = { ...PRICE_TERMS, services };
    expect(priceTermsSchema.parse(terms).services?.lines).toHaveLength(3);
    expect(priceTermsSchema.parse(PRICE_TERMS).services).toBeUndefined();
    const only = { pricedAt: "2026-12-08T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", services };
    expect(parses(ContratoFirmado.subject, { ...a1(ContratoFirmado.subject), planCode: SERVICES_PLAN_CODE, planName: "Servicios Vijor", users: 8, visitsIncluded: 0, priceTerms: only })).toBe(true);
  });

  it("every line needs its charge type; unknown units, a line without lines or a float price are refused", () => {
    const bad = (x: Record<string, unknown>) => servicesTermsSchema.safeParse({ ...services, lines: [{ ...services.lines[0], ...x }] }).success;
    expect(bad({})).toBe(true);
    expect(bad({ chargeType: undefined })).toBe(false);
    expect(bad({ chargeType: "unico" })).toBe(false);
    expect(bad({ unit: "metro" })).toBe(false);
    expect(bad({ unitPrice: "25" })).toBe(false);
    expect(servicesTermsSchema.safeParse({ ...services, lines: [] }).success).toBe(false);
    expect(servicesTermsSchema.safeParse({ ...services, nrc: undefined }).success).toBe(false);
  });

  it("ventas.cotizacion.enviada may carry the services totals and the chosen channels (optional)", () => {
    const sample = (A1_SAMPLES["ventas.cotizacion.enviada.v1"] ?? SAMPLES["ventas.cotizacion.enviada.v1"]) as Record<string, unknown>;
    const services = { proposalNumber: "PS-2027-0001", mrcTotal: usd("124.12"), nrcTotal: usd("133.75") };
    expect(parses("ventas.cotizacion.enviada.v1", { ...sample, services, channels: ["whatsapp"] })).toBe(true);
    expect(parses("ventas.cotizacion.enviada.v1", { ...sample, channels: [] })).toBe(false);
    expect(parses("ventas.cotizacion.enviada.v1", { ...sample, channels: ["sms"] })).toBe(false);
  });

  it("contract kind and invoice line source servicios are accepted (additive widening)", () => {
    expect(contractKindSchema.options.at(-1)).toBe("servicios");
    expect(invoiceLineSourceSchema.options.at(-1)).toBe("servicios");
  });

  it("catalogo.servicio.actualizado and catalogo.operador.actualizado", () => {
    const svc = {
      serviceCode: "internet_vijor",
      name: "Internet Vijor",
      summary: "Internet a nombre de Vijor, con un solo contrato y una sola factura.",
      unit: "enlace",
      chargeType: "mrc",
      pricing: "costo_mas_margen",
      price: usd("0.00"),
      internalCost: usd("0.00"),
      minQty: 1,
      params: { INTERNET_MIN_MARKUP: "0.35" },
      sort: 60,
      active: true,
      itbmsRate: "0.07",
      effectiveFrom: "2027-01-01T05:00:00.000Z",
    };
    expect(parses(ServicioActualizado.subject, svc)).toBe(true);
    expect(parses(ServicioActualizado.subject, { ...svc, params: { INTERNET_MIN_MARKUP: "35%" } })).toBe(false);
    const op = { carrierCode: "op_x", name: "Operador X", resaleAgreementInForce: true, agreementRef: "Convenio 2026-01", expiresOn: "2027-12-31", active: true };
    expect(parses(OperadorActualizado.subject, op)).toBe(true);
    expect(parses(OperadorActualizado.subject, { ...op, expiresOn: "31/12/2027" })).toBe(false);
  });
});
