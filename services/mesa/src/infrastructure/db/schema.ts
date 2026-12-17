import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { KpiReport } from "../../domain/kpi.js";
import type { SecurityState } from "../../domain/security.js";
import type { SlaState } from "../../domain/sla.js";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

// C11: runtime imports are only drizzle and the kit schema; enum literals are inline and
// test/enums.test.ts checks them against the domain constants and the @vijor/events enums.

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};
/** Read models, counters and insert-only rows (no user authorship). */
const stamps = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};
const tstz = (name: string) => timestamp(name, { withTimezone: true });

export interface AccountContactRm {
  contactId: string;
  name: string;
  role?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
}
export interface AccountSiteRm {
  siteId: string;
  name: string;
  address: string;
  onsiteCoverage: boolean;
}
export interface GeoPoint {
  lat: number;
  lng: number;
  accuracyM?: number | undefined;
}
export interface Classification {
  rule: string;
  auto: boolean;
  overriddenBy?: string | undefined;
  /** A1 (D28): the phrase that matched the security hint; internal triage only. */
  suspectedSecurity?: string | undefined;
}
export interface TicketLinkInfo {
  monitorId: string;
  incidentId: string;
  target: string;
  siteName?: string | undefined;
  downAt: string;
  upAt?: string | undefined;
  downtimeMin?: number | undefined;
}

export const technicians = pgTable("technicians", {
  id: uuid("id").primaryKey().defaultRandom(),
  keycloakUserId: text("keycloak_user_id").unique(),
  /** Phase 3: lowercase; the anchor that links the Keycloak user (sub back-filled, N42). */
  email: text("email").unique(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  skills: jsonb("skills").notNull().default([]),
  ...common,
});

/** One row per tenant: weekly opening hours, visit slot starts, notice and horizon (domain/agenda.ts reads it). */
export const businessCalendar = pgTable("business_calendar", {
  id: uuid("id").primaryKey().defaultRandom(),
  timezone: text("timezone").notNull().default("America/Panama"),
  weekly: jsonb("weekly").notNull(),
  ...common,
});

export const holidays = pgTable("holidays", {
  day: date("day").primaryKey(),
  name: text("name").notNull(),
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Occupied capacity of a technician. A row exists only when the slot is taken
 * (reserved by a visit, done, or blocked by an admin); free slots are computed.
 * The unique index is the guard against double booking.
 */
export const techSlots = pgTable(
  "tech_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    technicianId: uuid("technician_id")
      .notNull()
      .references(() => technicians.id),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    durationMin: integer("duration_min").notNull().default(120),
    kind: text("kind", { enum: ["preventa", "soporte", "preventiva", "instalacion", "bloqueo"] }).notNull(),
    status: text("status", { enum: ["reservado", "hecho", "bloqueado"] }).notNull(),
    note: text("note"),
    ...common,
  },
  (t) => [uniqueIndex("tech_slots_technician_start_uq").on(t.technicianId, t.startAt), index("tech_slots_start_idx").on(t.startAt)],
);

/** TK-YYYY-NNNN numbering (copy of the ventas counter). */
export const counters = pgTable(
  "counters",
  { kind: text("kind").notNull(), year: integer("year").notNull(), value: integer("value").notNull().default(0), ...stamps },
  (t) => [primaryKey({ columns: [t.kind, t.year] })],
);

/** Key/value settings of mesa: whatsapp_tickets_since (N2); `monitoreo_events_since` stays in old databases, unused since Phase 8. */
export const mesaSettings = pgTable("mesa_settings", { key: text("key").primaryKey(), value: jsonb("value").notNull(), ...stamps });

export const slaPolicies = pgTable(
  "sla_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    responseMinutes: integer("response_minutes").notNull().default(120),
    onsiteNextBusinessDay: boolean("onsite_next_business_day").notNull().default(true),
    escalateAtMinutes1: integer("escalate_at_minutes_1").notNull().default(60),
    escalateAtMinutes2: integer("escalate_at_minutes_2").notNull().default(90),
    ...common,
  },
  (t) => [uniqueIndex("sla_policies_code_uq").on(t.tenantId, t.code)],
);

/** ACCOUNT_RM: identity of a customer (clientes.cuenta.creada|actualizada). Never stores credentials. */
export const accountRm = pgTable("account_rm", {
  accountId: uuid("account_id").primaryKey(),
  company: text("company").notNull(),
  ruc: text("ruc"),
  whatsapp: text("whatsapp"),
  billingEmail: text("billing_email"),
  contacts: jsonb("contacts").$type<AccountContactRm[]>().notNull().default([]),
  sites: jsonb("sites").$type<AccountSiteRm[]>().notNull().default([]),
  status: text("status", { enum: ["activo", "suspendido", "cancelado"] }).notNull().default("activo"),
  lastEventAt: tstz("last_event_at").notNull(),
  ...stamps,
});

/** CONTRACT_RM: one row per clientes contract (clientes.contrato.*, cuenta.actualizada snapshots). */
export const contractRm = pgTable(
  "contract_rm",
  {
    contractId: uuid("contract_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    kind: text("kind", { enum: ["soporte", "internet", "productos", "servicios"] }).notNull(),
    number: text("number"),
    planCode: text("plan_code").notNull(),
    planName: text("plan_name"),
    users: integer("users").notNull().default(0),
    visitsIncluded: integer("visits_included").notNull().default(0),
    slaPolicy: jsonb("sla_policy").$type<{ responseMin: number; onsiteNextBusinessDay: boolean }>().notNull(),
    sites: jsonb("sites").$type<string[]>().notNull().default([]),
    startAt: tstz("start_at").notNull(),
    endAt: tstz("end_at").notNull(),
    status: text("status", { enum: ["activo", "por_vencer", "renovado", "cancelado"] }).notNull(),
    effectiveEndAt: tstz("effective_end_at"),
    lastEventAt: tstz("last_event_at").notNull(),
    ...stamps,
  },
  (t) => [index("contract_rm_account_idx").on(t.accountId, t.kind)],
);

export const tickets = pgTable(
  "tickets",
  {
    /** Default random; NetOps and Microsoft 365 tickets are inserted with the id pre-allocated by integraciones / clientes (N1). */
    id: uuid("id").primaryKey().defaultRandom(),
    number: text("number").notNull(),
    correlationId: uuid("correlation_id").notNull(),
    accountId: uuid("account_id"),
    contractId: uuid("contract_id"),
    leadId: uuid("lead_id"),
    siteId: uuid("site_id"),
    channel: text("channel", { enum: ["whatsapp", "email", "portal", "rmm", "manual", "monitor"] }).notNull(),
    kind: text("kind", { enum: ["incidente", "solicitud", "mantenimiento", "alerta_rmm", "enlace", "incidente_seguridad"] }).notNull(),
    priority: text("priority", { enum: ["baja", "media", "alta", "critica"] }).notNull(),
    status: text("status", { enum: ["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio", "resuelto", "cerrado"] })
      .notNull()
      .default("nuevo"),
    subject: text("subject").notNull(),
    description: text("description"),
    requesterName: text("requester_name"),
    requesterPhone: text("requester_phone"),
    requesterEmail: text("requester_email"),
    contactId: uuid("contact_id"),
    /** Digits as received (inbound) or as typed; notificaciones normalizes to E.164. */
    customerWhatsapp: text("customer_whatsapp"),
    conversationId: uuid("conversation_id"),
    /** conversation:<uuid> | netops:<NetOps id> | preventiva:<accountId>:<YYYY-MM>; history: rmm:<alertId> | backup:<agentId> | link:<incidentId> */
    externalRef: text("external_ref"),
    assigneeId: uuid("assignee_id").references(() => technicians.id),
    /** Customer-facing ticket messages are sent only when true (N16). */
    notifyCustomer: boolean("notify_customer").notNull().default(false),
    classification: jsonb("classification").$type<Classification>(),
    link: jsonb("link").$type<TicketLinkInfo>(),
    /** SLA base instant: min(receivedAt, now) for WhatsApp, creation time otherwise (N9). */
    openedAt: tstz("opened_at").notNull(),
    slaPolicyCode: text("sla_policy_code"),
    slaExempt: boolean("sla_exempt").notNull().default(false),
    slaClockStartsAt: tstz("sla_clock_starts_at"),
    firstResponseDueAt: tstz("first_response_due_at"),
    onsiteDueAt: tstz("onsite_due_at"),
    firstResponseAt: tstz("first_response_at"),
    resolvedAt: tstz("resolved_at"),
    resolvedBy: text("resolved_by"),
    closedAt: tstz("closed_at"),
    pausedMinutes: integer("paused_minutes").notNull().default(0),
    pausedSince: tstz("paused_since"),
    slaState: jsonb("sla_state").$type<SlaState>().notNull().default({ plan: 0, escalated: {}, breached: {} }),
    /** Earliest pending SLA instant (escalation, due, on-site due); the sweep reads `<= now()`. */
    nextSlaCheckAt: tstz("next_sla_check_at"),
    resolutionCode: text("resolution_code"),
    resolutionNote: text("resolution_note"),
    customerSummary: text("customer_summary"),
    ...common,
  },
  (t) => [
    uniqueIndex("tickets_number_uq").on(t.number),
    uniqueIndex("tickets_open_ref_uq").on(t.externalRef).where(sql`external_ref is not null and status not in ('resuelto', 'cerrado')`),
    index("tickets_ref_idx").on(t.externalRef, t.openedAt),
    index("tickets_status_idx").on(t.status, t.openedAt),
    index("tickets_account_idx").on(t.accountId, t.openedAt),
    index("tickets_assignee_idx").on(t.assigneeId, t.status),
    index("tickets_sla_check_idx").on(t.nextSlaCheckAt),
  ],
);

export const ticketEvents = pgTable(
  "ticket_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["mensaje", "nota", "estado", "escalado", "sla", "visita", "sistema", "adjunto"] }).notNull(),
    direction: text("direction", { enum: ["in", "out", "internal"] }).notNull(),
    body: text("body"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    authorKind: text("author_kind", { enum: ["cliente", "staff", "sistema"] }).notNull(),
    authorId: text("author_id"),
    authorName: text("author_name"),
    /** wa:<messageId> | pwa:<clientEventId> | sla:<ticketId>:e<level> | sla:<ticketId>:breach:<kind> | netops:<externalId>:<action>:<at> | watch:<visitId> | sec:<ticketId>:<stage|hint|cerrado> | xq:<quoteId|visitId>:<state> */
    dedupeKey: text("dedupe_key"),
    at: tstz("at").notNull().defaultNow(),
    ...stamps,
  },
  (t) => [uniqueIndex("ticket_events_dedupe_uq").on(t.dedupeKey), index("ticket_events_ticket_idx").on(t.ticketId, t.at)],
);

export const visits = pgTable(
  "visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id").references(() => tickets.id), // Phase 3: FK added (existing rows are null)
    /** The capacity row; removed when the visit is cancelled (FK sets this to null), `scheduledAt` keeps the history. */
    slotId: uuid("slot_id").references(() => techSlots.id, { onDelete: "set null" }),
    scheduledAt: tstz("scheduled_at").notNull(),
    visitRequestId: uuid("visit_request_id"),
    accountId: uuid("account_id"),
    leadId: uuid("lead_id"),
    /** Phase 3: kept after a cancellation deletes the slot row; back-filled from tech_slots (N28). */
    technicianId: uuid("technician_id").references(() => technicians.id),
    siteId: uuid("site_id"),
    /** Panamá YYYY-MM of scheduled_at: quota bucket for soporte/preventiva (null for preventa). */
    period: text("period"),
    kind: text("kind", { enum: ["preventa", "soporte", "preventiva", "instalacion"] }).notNull(),
    status: text("status", { enum: ["confirmada", "en_camino", "en_sitio", "hecha", "no_show", "cancelada"] }).notNull(),
    address: text("address").notNull(),
    checkinAt: tstz("checkin_at"),
    checkinGeo: jsonb("checkin_geo").$type<GeoPoint>(),
    checkinDeviceAt: tstz("checkin_device_at"),
    checkinReceivedAt: tstz("checkin_received_at"),
    checkoutAt: tstz("checkout_at"),
    checkoutGeo: jsonb("checkout_geo").$type<GeoPoint>(),
    checkoutDeviceAt: tstz("checkout_device_at"),
    checkoutReceivedAt: tstz("checkout_received_at"),
    summary: text("summary"),
    notes: text("notes"),
    reportKey: text("report_key"),
    /** O4: the service form — who signed (or that the customer was absent), the PNG in bucket `firmas`, PDF tries. */
    signerName: text("signer_name"),
    signerIdNumber: text("signer_id_number"),
    signatureKey: text("signature_key"),
    customerAbsent: boolean("customer_absent").notNull().default(false),
    reportAttempts: integer("report_attempts").notNull().default(0),
    /** Plan B: the installation checklist (codes of INSTALL_CHECKS that the technician confirmed). */
    checklist: jsonb("checklist").$type<string[]>(),
    billableExtra: boolean("billable_extra").notNull().default(false),
    sinCheckinAlertedAt: tstz("sin_checkin_alerted_at"),
    cancelReason: text("cancel_reason"),
    /** A1 (D10): quote of a billable extra visit, from ventas' events; null = never quoted (shown as "pendiente"). */
    extraQuoteStatus: text("extra_quote_status", { enum: ["pendiente", "enviada", "aceptada", "rechazada", "anulada"] }),
    extraQuoteId: uuid("extra_quote_id"),
    extraQuoteNumber: text("extra_quote_number"),
    /** The quote's validUntil = the acceptance deadline; the sweep cancels a visit still `enviada` at this instant. */
    extraQuoteValidUntil: tstz("extra_quote_valid_until"),
    ...common,
  },
  (t) => [
    uniqueIndex("visits_visit_request_uq").on(t.visitRequestId),
    index("visits_lead_idx").on(t.leadId),
    index("visits_scheduled_idx").on(t.scheduledAt),
    index("visits_ticket_idx").on(t.ticketId),
    index("visits_technician_idx").on(t.technicianId, t.scheduledAt),
    index("visits_account_period_idx").on(t.accountId, t.period),
    index("visits_extra_quote_idx").on(t.extraQuoteStatus, t.extraQuoteValidUntil),
  ],
);

export const visitPhotos = pgTable(
  "visit_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id, { onDelete: "cascade" }),
    clientEventId: uuid("client_event_id").notNull(),
    key: text("key").notNull(),
    contentType: text("content_type").notNull(),
    bytes: integer("bytes").notNull(),
    takenAt: tstz("taken_at"),
    ...common,
  },
  (t) => [uniqueIndex("visit_photos_client_event_uq").on(t.clientEventId), index("visit_photos_visit_idx").on(t.visitId)],
);

/** VISIT_QUOTA: one row per account and Panamá month; used/extra_used are recomputed from visits at check-out. */
export const visitQuotas = pgTable(
  "visit_quotas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").notNull(),
    period: text("period").notNull(),
    contractId: uuid("contract_id"),
    included: integer("included").notNull(),
    used: integer("used").notNull().default(0),
    extraUsed: integer("extra_used").notNull().default(0),
    ...stamps,
  },
  (t) => [uniqueIndex("visit_quotas_account_period_uq").on(t.accountId, t.period)],
);

export const equipment = pgTable(
  "equipment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").notNull(),
    siteId: uuid("site_id"),
    type: text("type", { enum: ["computadora", "laptop", "servidor", "router", "switch", "ap", "impresora", "ups", "camara", "otro"] }).notNull(),
    hostname: text("hostname").notNull(),
    hostnameNorm: text("hostname_norm").notNull(),
    serial: text("serial"),
    serialNorm: text("serial_norm"),
    os: text("os"),
    status: text("status", { enum: ["activo", "retirado", "desconocido"] }).notNull().default("activo"),
    /** `rmm` = history of the Phase-3 RMM sync (retired by the Phase-8 migration); new rows are always `manual` (D13). */
    source: text("source", { enum: ["manual", "rmm"] }).notNull(),
    note: text("note"),
    ...common,
  },
  (t) => [
    // Phase 8 (B3): a retired row never holds its serial, so the device can be registered again.
    uniqueIndex("equipment_serial_uq").on(t.accountId, t.serialNorm).where(sql`serial_norm is not null and status <> 'retirado'`),
    index("equipment_account_idx").on(t.accountId, t.status),
  ],
);

/** Idempotency ledger of client commands (N3): claim first, store the response, replay it. */
export const clientCommands = pgTable(
  "client_commands",
  {
    clientEventId: uuid("client_event_id").primaryKey(),
    op: text("op", {
      enum: [
        "checkin",
        "checkout",
        "no_show",
        "visit_note",
        "photo",
        "ticket_status",
        "ticket_resolve",
        "ticket_event",
        "equipment_create",
        "equipment_update",
        "depart",
        // Phase 5 (§5.2): portal ticket and customer reply; target = the account (text enum, no migration)
        "portal_ticket",
        "portal_message",
      ],
    }).notNull(),
    targetId: uuid("target_id").notNull(),
    technicianId: uuid("technician_id"),
    actorSub: text("actor_sub"),
    deviceAt: tstz("device_at"),
    receivedAt: tstz("received_at").notNull().defaultNow(),
    statusCode: integer("status_code").notNull().default(0),
    response: jsonb("response").notNull().default({}),
    ...stamps,
  },
  (t) => [index("client_commands_target_idx").on(t.targetId)],
);

/** A1 (D27): one row per confirmed security incident: the 72-h clock and the incident register (DE 285 art. 38). Outlives the ticket. */
export const securityIncidents = pgTable(
  "security_incidents",
  {
    ticketId: uuid("ticket_id")
      .primaryKey()
      .references(() => tickets.id),
    accountId: uuid("account_id").notNull(),
    /** When Vijor learned of it (≤ now, ≥ ticket opening − 30 days); the 72 calendar hours run from here [LEGAL]. */
    knownAt: tstz("known_at").notNull(),
    deadlineAt: tstz("deadline_at").notNull(),
    status: text("status", { enum: ["abierto", "cerrado"] }).notNull().default("abierto"),
    detectedBy: text("detected_by", { enum: ["cliente", "personal", "pista", "monitoreo"] }).notNull(),
    personalData: text("personal_data", { enum: ["si", "no", "por_determinar"] }).notNull().default("por_determinar"),
    /** Customer-facing: what happened, as far as we know. */
    summary: text("summary"),
    /** Customer-facing: what we are doing. */
    measures: text("measures"),
    /** Register: categories of personal data possibly affected (free labels, ≤ 20). */
    dataCategories: jsonb("data_categories").$type<string[]>().notNull().default([]),
    /** Register: estimated number of people affected, when known. */
    affectedEstimate: integer("affected_estimate"),
    confirmedBy: text("confirmed_by").notNull(),
    confirmedAt: tstz("confirmed_at").notNull(),
    /** The customer says it informed ANTAI and the data subjects. */
    customerReportedAt: tstz("customer_reported_at"),
    closedReason: text("closed_reason", { enum: ["notificado_por_cliente", "no_aplica"] }),
    closeNote: text("close_note"),
    closedAt: tstz("closed_at"),
    closedBy: text("closed_by"),
    state: jsonb("state").$type<SecurityState>().notNull().default({ sent: {}, skipped: [] }),
    /** Earliest pending stage instant; the 60-s sweep reads `<= now()`; null when closed or nothing pending. */
    nextCheckAt: tstz("next_check_at"),
    ...common,
  },
  (t) => [index("security_incidents_check_idx").on(t.nextCheckAt), index("security_incidents_account_idx").on(t.accountId, t.knownAt)],
);

/**
 * A2 (contract «Reclamos y derechos del usuario», owner 2026-11-21): a ticket marked as a customer claim. Number
 * RC-YYYY-NNNN, a written answer due within 10 Panamá business days (`domain/claims.ts`, holidays from `holidays`); the
 * 60-s sweep (and the BullMQ repeatable `claims-watch`) sends each stage once while it is `abierto`.
 */
export const customerClaims = pgTable(
  "customer_claims",
  {
    ticketId: uuid("ticket_id")
      .primaryKey()
      .references(() => tickets.id),
    accountId: uuid("account_id"),
    number: text("number").notNull(),
    channel: text("channel", { enum: ["whatsapp", "email", "portal", "manual"] }).notNull(),
    category: text("category", { enum: ["enlace", "facturacion", "calidad", "atencion", "otro"] }).notNull().default("otro"),
    receivedAt: tstz("received_at").notNull(),
    dueAt: tstz("due_at").notNull(),
    status: text("status", { enum: ["abierto", "respondido", "cerrado", "escalado_asep"] }).notNull().default("abierto"),
    /** The written answer that stops the clock: its text and/or a link to the document sent. */
    respondedAt: tstz("responded_at"),
    responseText: text("response_text"),
    responseUrl: text("response_url"),
    respondedBy: text("responded_by"),
    escalatedAt: tstz("escalated_at"),
    escalationNote: text("escalation_note"),
    closedAt: tstz("closed_at"),
    registeredBy: text("registered_by").notNull(),
    /** { sent: { por_vencer?, ultimo_dia?, vencido? } } (ISO instants; skipped stages too), `simulated` for dev runs. */
    state: jsonb("state").$type<{ sent: Partial<Record<"por_vencer" | "ultimo_dia" | "vencido", string>>; skipped?: string[]; simulated?: boolean }>().notNull().default({ sent: {} }),
    nextCheckAt: tstz("next_check_at"),
    ...common,
  },
  (t) => [uniqueIndex("customer_claims_number_uq").on(t.number), index("customer_claims_check_idx").on(t.nextCheckAt), index("customer_claims_status_idx").on(t.status, t.dueAt)],
);

/** A1 (D31): frozen KPIs of a closed Panamá month (point-in-time values such as endpoints per technician). */
export const kpiSnapshots = pgTable("kpi_snapshots", {
  period: text("period").primaryKey(),
  computedAt: tstz("computed_at").notNull(),
  report: jsonb("report").$type<KpiReport>().notNull(),
  ...stamps,
});

export const mesaSchema = {
  technicians,
  businessCalendar,
  holidays,
  techSlots,
  counters,
  mesaSettings,
  slaPolicies,
  accountRm,
  contractRm,
  tickets,
  ticketEvents,
  visits,
  visitPhotos,
  visitQuotas,
  equipment,
  clientCommands,
  securityIncidents,
  customerClaims,
  kpiSnapshots,
};
