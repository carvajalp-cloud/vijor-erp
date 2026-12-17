import { z } from "zod";

import { customerDataAccessSchema, equipmentTypeSchema } from "./common.js";
import { defineEvent, periodSchema } from "./envelope.js";

const uuid = z.string().uuid();
const dt = z.string().datetime({ offset: true });

// ── shared vocabulary of the help desk (docs/data-model.md § mesa) ───────────
/** O4 (2026-12-15): "instalacion" — a new service installed on site (no included-visit quota). */
export const visitKindSchema = z.enum(["preventa", "soporte", "preventiva", "instalacion"]);
export const ticketChannelSchema = z.enum(["whatsapp", "email", "portal", "rmm", "manual", "monitor"]);
/** A1 widening (D27): "incidente_seguridad" — consumer-first (notificaciones before mesa). */
export const ticketKindSchema = z.enum(["incidente", "solicitud", "mantenimiento", "alerta_rmm", "enlace", "incidente_seguridad"]);
export const ticketStatusSchema = z.enum(["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio", "resuelto", "cerrado"]);
export const ticketPrioritySchema = z.enum(["baja", "media", "alta", "critica"]);
export const slaKindSchema = z.enum(["respuesta", "sitio"]);
/** What a mesa.ticket.actualizado reports. Internal notes emit nothing. */
export const ticketChangeSchema = z.enum(["estado", "asignacion", "clasificacion", "respuesta", "mensaje_cliente", "reapertura"]);
export const equipmentStatusSchema = z.enum(["activo", "retirado", "desconocido"]);
export const geoSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().optional(),
});
export const requesterSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  phone: z.string().min(6).max(30).optional(),
  email: z.string().email().optional(),
  contactId: uuid.optional(),
});
export const equipmentItemSchema = z.object({
  equipmentId: uuid,
  /** RMM agent id when the item came from (or was linked to) the RMM. */
  assetId: z.string().min(1).max(120).optional(),
  type: equipmentTypeSchema,
  hostname: z.string().min(1).max(120),
  serial: z.string().min(1).max(120).optional(),
  os: z.string().min(1).max(200).optional(),
  status: equipmentStatusSchema,
  source: z.enum(["manual", "rmm"]),
  siteId: uuid.optional(),
  lastSeenAt: dt.optional(),
});

// ── agenda (Phase 1, additive in Phase 3) ────────────────────────────────────
export const VisitaConfirmada = defineEvent({
  type: "mesa.visita.confirmada",
  version: 1,
  description: "A technician slot was reserved for a visit (pre-sale, support or preventive).",
  payload: z.object({
    visitId: z.string().uuid(),
    visitRequestId: z.string().uuid().optional(),
    ticketId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    at: z.string().datetime({ offset: true }),
    durationMin: z.number().int().positive(),
    technicianId: z.string().uuid(),
    technicianName: z.string().min(1),
    address: z.string().min(1),
    // Phase 3, optional (v1 kept)
    kind: visitKindSchema.optional(),
    ticketNumber: z.string().min(1).optional(),
    siteId: z.string().uuid().optional(),
    siteName: z.string().min(1).optional(),
    customerWhatsapp: z.string().min(6).max(20).optional(),
    contactName: z.string().min(1).optional(),
    billableExtra: z.boolean().optional(),
  }),
});

// VisitaRechazada, agendaSlotSchema and AgendaCupos: unchanged since Phase 1 (verbatim).
export const VisitaRechazada = defineEvent({
  type: "mesa.visita.rechazada",
  version: 1,
  description: "No slot could be reserved; the requester must offer another date.",
  payload: z.object({
    visitRequestId: z.string().uuid(),
    reason: z.enum(["sin_cupo", "fuera_de_cobertura", "cancelada"]),
    nextAvailableAt: z.string().datetime({ offset: true }).optional(),
  }),
});

/** A free pre-sale slot as the public site may offer it. */
export const agendaSlotSchema = z.object({
  startAt: z.string().datetime({ offset: true }),
  durationMin: z.number().int().positive(),
  technicianId: z.string().uuid(),
});

export const AgendaCupos = defineEvent({
  type: "mesa.agenda.cupos",
  version: 1,
  description:
    "Snapshot of the free pre-sale visit slots for the booking horizon. Published after every change and periodically; ventas keeps it as its SLOT_RM read model.",
  payload: z.object({
    kind: z.literal("preventa"),
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    generatedAt: z.string().datetime({ offset: true }),
    slots: z.array(agendaSlotSchema),
  }),
});

// ── tickets ──────────────────────────────────────────────────────────────────
export const TicketCreado = defineEvent({
  type: "mesa.ticket.creado",
  version: 1,
  description: "A ticket entered the single queue (any channel). notificaciones answers with the number when notifyCustomer.",
  payload: z.object({
    ticketId: uuid,
    number: z.string().regex(/^TK-\d{4}-\d{4,}$/),
    accountId: uuid.optional(),
    contractId: uuid.optional(),
    leadId: uuid.optional(),
    siteId: uuid.optional(),
    company: z.string().min(1).optional(),
    channel: ticketChannelSchema,
    kind: ticketKindSchema,
    priority: ticketPrioritySchema,
    status: ticketStatusSchema,
    subject: z.string().min(1).max(200),
    description: z.string().max(4000).optional(),
    requester: requesterSchema.optional(),
    /** notificaciones conversation of a WhatsApp ticket (external_ref conversation:<id>). */
    conversationId: uuid.optional(),
    /** Digits (E.164 without "+", or as typed); notificaciones normalizes with waId(). */
    customerWhatsapp: z.string().min(6).max(20).optional(),
    externalRef: z.string().min(3).max(200).optional(),
    assigneeId: uuid.optional(),
    openedAt: dt,
    slaExempt: z.boolean(),
    slaPolicyCode: z.string().min(1).optional(),
    slaClockStartsAt: dt.optional(),
    slaResponseDueAt: dt.optional(),
    /** Renamed from the catalogue's slaResolutionDueAt; set once a visit is scheduled. */
    slaOnsiteDueAt: dt.optional(),
    classification: z
      .object({
        rule: z.string().min(1).max(200),
        auto: z.boolean(),
        /** A1 (D28): the phrase that matched the security hint; internal triage only, never changes kind or priority. */
        suspectedSecurity: z.string().min(1).max(60).optional(),
      })
      .optional(),
    notifyCustomer: z.boolean(),
  }),
});

export const TicketActualizado = defineEvent({
  type: "mesa.ticket.actualizado",
  version: 1,
  description: "Status, assignment or classification changed, staff replied (replyText), the customer added a message, or the ticket reopened.",
  payload: z.object({
    ticketId: uuid,
    number: z.string().min(1),
    accountId: uuid.optional(),
    conversationId: uuid.optional(),
    customerWhatsapp: z.string().min(6).max(20).optional(),
    notifyCustomer: z.boolean(),
    change: ticketChangeSchema,
    status: ticketStatusSchema,
    previousStatus: ticketStatusSchema.optional(),
    kind: ticketKindSchema,
    priority: ticketPrioritySchema,
    assigneeId: uuid.optional(),
    assigneeName: z.string().min(1).optional(),
    /** The ticket_event behind a reply or a customer message (message dedupe key). */
    eventRef: uuid.optional(),
    replyText: z.string().min(1).max(4000).optional(),
    replyAuthor: z.string().min(1).max(120).optional(),
    /** change = mensaje_cliente: mesa decided the customer gets ticket_mensaje_agregado (N17). */
    ackCustomer: z.boolean().optional(),
    /** change = mensaje_cliente: isOpenAt(now) per the mesa calendar (holidays included). */
    withinBusinessHours: z.boolean().optional(),
    slaPaused: z.boolean(),
    slaResponseDueAt: dt.optional(),
    firstResponseAt: dt.optional(),
    at: dt,
    /** A1 (D28): change = "mensaje_cliente" and the security hint matched for the first time on this ticket. */
    suspectedSecurity: z.string().min(1).max(60).optional(),
  }),
});

export const TicketResuelto = defineEvent({
  type: "mesa.ticket.resuelto",
  version: 1,
  description: "The ticket was resolved (staff, check-out or monitoring). Carries the SLA outcome.",
  payload: z.object({
    ticketId: uuid,
    number: z.string().min(1),
    accountId: uuid.optional(),
    contractId: uuid.optional(),
    leadId: uuid.optional(),
    company: z.string().min(1).optional(),
    conversationId: uuid.optional(),
    customerWhatsapp: z.string().min(6).max(20).optional(),
    requesterName: z.string().min(1).optional(),
    channel: ticketChannelSchema,
    kind: ticketKindSchema,
    priority: ticketPrioritySchema,
    openedAt: dt,
    resolvedAt: dt,
    resolvedBy: z.string().min(1).max(120),
    resolutionCode: z.string().min(1).max(60),
    /** Only this text reaches the customer; the internal note never does (N33). */
    customerSummary: z.string().min(1).max(1000).optional(),
    firstResponseAt: dt.optional(),
    responseBusinessMin: z.number().int().nonnegative().optional(),
    slaExempt: z.boolean(),
    slaOk: z.boolean(),
    breached: z.object({ respuesta: z.boolean(), sitio: z.boolean() }),
    notifyCustomer: z.boolean(),
  }),
});

export const TicketCerrado = defineEvent({
  type: "mesa.ticket.cerrado",
  version: 1,
  description: "Final state (closed by staff after resolution).",
  payload: z.object({
    ticketId: uuid,
    number: z.string().min(1),
    accountId: uuid.optional(),
    conversationId: uuid.optional(),
    closedAt: dt,
    closedBy: z.string().min(1).max(120),
    resolutionCode: z.string().min(1).max(60).optional(),
    resolvedAt: dt.optional(),
    firstResponseAt: dt.optional(),
  }),
});

// ── SLA ──────────────────────────────────────────────────────────────────────
export const SlaEscalado = defineEvent({
  type: "mesa.sla.escalado",
  version: 1,
  description: "An escalation level of the first-response clock (60 → coordinador, 90 → admin in the standard policy) fired without a response.",
  payload: z.object({
    ticketId: uuid,
    number: z.string().min(1),
    accountId: uuid.optional(),
    company: z.string().min(1).optional(),
    /** Business minutes of the level (sla_policies; 60 and 90 in "estandar"). */
    level: z.number().int().positive(),
    escalatedTo: z.enum(["coordinador", "admin"]),
    assigneeId: uuid.optional(),
    assigneeName: z.string().min(1).optional(),
    priority: ticketPrioritySchema,
    subject: z.string().min(1).max(200),
    /** The first-response due instant. */
    dueAt: dt,
    elapsedBusinessMin: z.number().int().nonnegative(),
    firedAt: dt,
    simulated: z.boolean(),
  }),
});

export const SlaIncumplido = defineEvent({
  type: "mesa.sla.incumplido",
  version: 1,
  description: "A promise was missed (respuesta: no first response in time; sitio: no check-in by the on-site due). Recorded once per ticket and kind; billing applies the credit in Phase 4.",
  payload: z.object({
    ticketId: uuid,
    number: z.string().min(1),
    accountId: uuid,
    contractId: uuid,
    company: z.string().min(1).optional(),
    kind: slaKindSchema,
    dueAt: dt,
    breachedAt: dt,
    period: periodSchema,
    channel: ticketChannelSchema,
    ticketKind: ticketKindSchema,
    priority: ticketPrioritySchema,
    subject: z.string().min(1).max(200),
    assigneeId: uuid.optional(),
    simulated: z.boolean(),
  }),
});

// ── visits ───────────────────────────────────────────────────────────────────
export const VisitaCheckin = defineEvent({
  type: "mesa.visita.checkin",
  version: 1,
  description: "The technician arrived (PWA, possibly replayed after being offline). `at` is the device time corrected to the server clock.",
  payload: z.object({
    visitId: uuid,
    ticketId: uuid.optional(),
    ticketNumber: z.string().min(1).optional(),
    accountId: uuid.optional(),
    leadId: uuid.optional(),
    kind: visitKindSchema,
    technicianId: uuid,
    technicianName: z.string().min(1),
    at: dt,
    deviceAt: dt,
    receivedAt: dt,
    geo: geoSchema.optional(),
    scheduledAt: dt,
    address: z.string().min(1),
    late: z.boolean(),
    early: z.boolean(),
    onsiteDueAt: dt.optional(),
    onsiteOk: z.boolean().optional(),
  }),
});

export const VisitaCheckout = defineEvent({
  type: "mesa.visita.checkout",
  version: 1,
  description: "The technician finished the visit; the included-visit quota was recomputed.",
  payload: z.object({
    visitId: uuid,
    ticketId: uuid.optional(),
    accountId: uuid.optional(),
    contractId: uuid.optional(),
    leadId: uuid.optional(),
    kind: visitKindSchema,
    technicianId: uuid,
    at: dt,
    deviceAt: dt,
    receivedAt: dt,
    geo: geoSchema.optional(),
    checkinAt: dt,
    durationMin: z.number().int().nonnegative(),
    summary: z.string().max(2000).optional(),
    photos: z.number().int().nonnegative(),
    billableExtra: z.boolean(),
    period: periodSchema.optional(),
    quota: z.object({ included: z.number().int().nonnegative(), used: z.number().int().nonnegative() }).optional(),
  }),
});

export const VisitaSinCheckin = defineEvent({
  type: "mesa.visita.sin_checkin",
  version: 1,
  description: "A support or preventive visit has no check-in graceMin minutes after its scheduled start.",
  payload: z.object({
    visitId: uuid,
    ticketId: uuid.optional(),
    ticketNumber: z.string().min(1).optional(),
    accountId: uuid.optional(),
    company: z.string().min(1).optional(),
    kind: z.enum(["soporte", "preventiva", "instalacion"]),
    technicianId: uuid,
    technicianName: z.string().min(1),
    expectedAt: dt,
    detectedAt: dt,
    graceMin: z.number().int().positive(),
    address: z.string().min(1),
    simulated: z.boolean(),
  }),
});

export const VisitaExtraRequerida = defineEvent({
  type: "mesa.visita_extra.requerida",
  version: 1,
  description:
    "An on-site visit was scheduled beyond the plan's included visits of the month (billable_extra); ventas quotes it automatically and the customer accepts or rejects it (A1); billing is Phase 4.",
  payload: z.object({
    accountId: uuid,
    contractId: uuid,
    period: periodSchema,
    visitsUsed: z.number().int().nonnegative(),
    visitsIncluded: z.number().int().nonnegative(),
    ticketId: uuid,
    visitId: uuid,
    scheduledAt: dt,
    // A1, optional (v1 kept)
    ticketNumber: z.string().regex(/^TK-\d{4}-\d{4,}$/).optional(),
  }),
});

export const extraVisitVoidReasonSchema = z.enum(["cancelada", "no_show", "rechazada", "sin_aceptar"]);

export const VisitaExtraAnulada = defineEvent({
  type: "mesa.visita_extra.anulada",
  version: 1,
  description:
    "A1: a billable extra visit ended without being done — cancelled by staff, customer absent, declined by the customer, or not accepted before the deadline. ventas voids its quote; notificaciones tells the customer when it was not accepted in time; billing never charges it.",
  payload: z.object({
    visitId: uuid,
    ticketId: uuid.optional(),
    ticketNumber: z.string().regex(/^TK-\d{4}-\d{4,}$/).optional(),
    accountId: uuid,
    quoteId: uuid.optional(),
    scheduledAt: dt,
    reason: extraVisitVoidReasonSchema,
    at: dt,
  }),
});

// ── security incidents (A1) ──────────────────────────────────────────────────
export const securityStageSchema = z.enum(["confirmado", "recordatorio_24h", "recordatorio_48h", "alerta_66h", "vencido"]);
export const personalDataSchema = z.enum(["si", "no", "por_determinar"]);

export const IncidenteSeguridadAviso = defineEvent({
  type: "mesa.incidente_seguridad.aviso",
  version: 1,
  description:
    "A stage of the 72-hour clock of a confirmed security incident (DE 285/2021 arts. 37–38): confirmado (immediate notice, customer + internal), recordatorio_24h / recordatorio_48h (customer), alerta_66h / vencido (internal). Never an SLA breach, never a credit.",
  payload: z.object({
    ticketId: uuid,
    number: z.string().regex(/^TK-\d{4}-\d{4,}$/),
    accountId: uuid,
    company: z.string().min(1).optional(),
    stage: securityStageSchema,
    knownAt: dt,
    deadlineAt: dt,
    /** Whole hours until deadlineAt, never negative. */
    hoursLeft: z.number().int().nonnegative(),
    personalData: personalDataSchema,
    summary: z.string().min(1).max(2000).optional(),
    measures: z.string().min(1).max(2000).optional(),
    contactName: z.string().min(1).max(120).optional(),
    /** Digits as stored; notificaciones normalizes with waId(). */
    customerWhatsapp: z.string().min(6).max(20).optional(),
    confirmedBy: z.string().min(1).max(120),
    simulated: z.boolean(),
  }),
});

export const EquipoInventariado = defineEvent({
  type: "mesa.equipo.inventariado",
  version: 1,
  description: "Customer equipment was registered or changed (manual from the ERP/PWA, or synced from the RMM); changed items only.",
  payload: z.object({
    accountId: uuid,
    syncedAt: dt,
    source: z.enum(["manual", "rmm"]),
    equipment: z.array(equipmentItemSchema).min(1),
  }),
});

/** A2 (contract «Reclamos y derechos del usuario»): the stages of the 10-business-day clock of a customer claim. */
export const claimStageSchema = z.enum(["por_vencer", "ultimo_dia", "vencido"]);
export const claimChannelSchema = z.enum(["whatsapp", "email", "portal", "manual"]);

export const ReclamoAviso = defineEvent({
  type: "mesa.reclamo.aviso",
  version: 1,
  description:
    "A2: a customer claim (contract «Reclamos y derechos del usuario») is near or past its written-answer deadline of 10 Panamá business days: por_vencer (3 business days left) and ultimo_dia go to the team, vencido to the team and the owner. Internal only, never to the customer; each stage exactly once.",
  payload: z.object({
    ticketId: uuid,
    number: z.string().regex(/^TK-\d{4}-\d{4,}$/),
    claimNumber: z.string().regex(/^RC-\d{4}-\d{4,}$/),
    accountId: uuid.optional(),
    company: z.string().min(1).optional(),
    stage: claimStageSchema,
    channel: claimChannelSchema,
    receivedAt: dt,
    dueAt: dt,
    /** Business days left including today (0 once overdue). */
    businessDaysLeft: z.number().int().nonnegative(),
    subject: z.string().min(1).max(300).optional(),
    simulated: z.boolean(),
  }),
});

/** O4: the signed service form (PDF) of a finished visit is stored; notificaciones e-mails it to the customer. */
/** Plan B (Pablo 16-12): the customer signed the installation acta → the service and its billing start. */
export const InstalacionAceptada = defineEvent({
  type: "mesa.instalacion.aceptada",
  version: 1,
  description: "The customer signed the installation acta (recepción conforme): service and billing start at `at`.",
  payload: z.object({
    accountId: z.string().uuid(),
    visitId: z.string().uuid(),
    actaNumber: z.string().min(1),
    signerName: z.string().min(1),
    at: z.string().datetime({ offset: true }),
  }),
});

/** O12: the technician tapped "Voy en camino" (the customer gets a WhatsApp; the visit goes to en_camino). */
export const VisitaEnCamino = defineEvent({
  type: "mesa.visita.en_camino",
  version: 1,
  description: "The technician left for a confirmed visit.",
  payload: z.object({
    visitId: z.string().uuid(),
    ticketId: z.string().uuid().optional(),
    ticketNumber: z.string().min(1).optional(),
    accountId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    kind: visitKindSchema,
    technicianName: z.string().min(1),
    address: z.string().min(1),
    scheduledAt: z.string().datetime({ offset: true }),
    at: z.string().datetime({ offset: true }),
  }),
});

/** Plan B (2026-12-17): a customer visit was cancelled (the customer gets a WhatsApp; never for pre-sale visits). */
export const VisitaAnulada = defineEvent({
  type: "mesa.visita.anulada",
  version: 1,
  description: "A support / installation / preventive visit was cancelled.",
  payload: z.object({
    visitId: z.string().uuid(),
    ticketId: z.string().uuid().optional(),
    accountId: z.string().uuid(),
    kind: visitKindSchema,
    scheduledAt: z.string().datetime({ offset: true }),
    at: z.string().datetime({ offset: true }),
  }),
});

export const VisitaFormularioListo = defineEvent({
  type: "mesa.visita.formulario",
  version: 1,
  description: "O4: the service form of a finished visit (work done, photos, customer signature) was rendered to PDF and stored.",
  payload: z.object({
    visitId: uuid,
    ticketId: uuid.optional(),
    ticketNumber: z.string().min(1).max(40).optional(),
    accountId: uuid.optional(),
    leadId: uuid.optional(),
    kind: visitKindSchema,
    at: dt,
    technicianName: z.string().min(1).max(120),
    signerName: z.string().min(1).max(120).optional(),
    customerName: z.string().min(1).max(200).optional(),
    customerEmail: z.string().email().max(200).optional(),
    pdfKey: z.string().min(1).max(300),
    filename: z.string().min(1).max(120),
  }),
});

export const MesaConsultaRegistrada = defineEvent({
  type: "mesa.consulta.registrada",
  version: 1,
  description: "Phase 5: access to the account's tickets, equipment or visits in mesa (throttled); reportes stores it in the access log.",
  payload: customerDataAccessSchema,
});

export const mesaEvents = {
  VisitaConfirmada,
  VisitaRechazada,
  AgendaCupos,
  TicketCreado,
  TicketActualizado,
  TicketResuelto,
  TicketCerrado,
  SlaEscalado,
  SlaIncumplido,
  VisitaCheckin,
  VisitaCheckout,
  VisitaSinCheckin,
  VisitaExtraRequerida,
  EquipoInventariado,
  // A1 (14 → 16)
  IncidenteSeguridadAviso,
  VisitaExtraAnulada,
  // Phase 5 (16 → 17)
  MesaConsultaRegistrada,
  // A2 customer claims (17 → 18)
  ReclamoAviso,
  // O4 (18 → 19)
  VisitaFormularioListo, VisitaEnCamino, InstalacionAceptada, VisitaAnulada,
} as const;
