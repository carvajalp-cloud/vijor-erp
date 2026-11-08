import { boolean, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

/**
 * reportes (CONTRACT §7.1): 15 tables of this module + the 4 kit tables = 19.
 * Read models are fed only by events (never by another service's database); every row carries `tenant_id` and every
 * query filters `tenant_id = env.TENANT_ID`. Money numeric(12,2) + currency; balances are stored as delivered by
 * facturacion's events, never derived. Panamá time is computed in the domain (`src/domain/time.ts`).
 */
const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 12, scale: 2 }).notNull();

const stamps = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
};

const common = {
  ...stamps,
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

/** keys: "last_purge_day" (Panamá date of the last access-log purge), "last_sweep_at", "dev_holds" ({ accounts, prefixes }, dev/test). */
export const settings = pgTable("settings", { key: text("key").primaryKey(), value: jsonb("value").notNull(), ...stamps });

export const accountRm = pgTable("account_rm", {
  accountId: uuid("account_id").primaryKey(),
  company: text("company").notNull(),
  ruc: text("ruc"),
  dv: text("dv"),
  whatsapp: text("whatsapp"),
  billingEmail: text("billing_email"),
  status: text("status", { enum: ["activo", "suspendido", "cancelado"] }).notNull().default("activo"),
  lastEventAt: ts("last_event_at").notNull(),
  ...stamps,
});

export const contractRm = pgTable(
  "contract_rm",
  {
    contractId: uuid("contract_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    number: text("number"),
    kind: text("kind", { enum: ["soporte", "internet"] }).notNull(),
    planName: text("plan_name"),
    users: integer("users").notNull().default(0),
    visitsIncluded: integer("visits_included").notNull().default(0),
    startAt: ts("start_at").notNull(),
    endAt: ts("end_at").notNull(),
    effectiveEndAt: ts("effective_end_at"),
    status: text("status", { enum: ["activo", "por_vencer", "renovado", "cancelado"] }).notNull(),
    lastEventAt: ts("last_event_at").notNull(),
    ...stamps,
  },
  (t) => [index("contract_rm_account_idx").on(t.accountId)],
);

export const ticketRm = pgTable(
  "ticket_rm",
  {
    ticketId: uuid("ticket_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    number: text("number").notNull(),
    channel: text("channel").notNull(),
    kind: text("kind").notNull(),
    priority: text("priority").notNull(),
    subject: text("subject").notNull(),
    status: text("status").notNull(),
    openedAt: ts("opened_at").notNull(),
    firstResponseAt: ts("first_response_at"),
    resolvedAt: ts("resolved_at"),
    closedAt: ts("closed_at"),
    slaExempt: boolean("sla_exempt").notNull().default(false),
    responseBusinessMin: integer("response_business_min"),
    breachedRespuestaAt: ts("breached_respuesta_at"),
    breachedSitioAt: ts("breached_sitio_at"),
    lastEventAt: ts("last_event_at").notNull(),
    ...stamps,
  },
  (t) => [index("ticket_rm_account_opened_idx").on(t.accountId, t.openedAt), index("ticket_rm_account_resolved_idx").on(t.accountId, t.resolvedAt)],
);

export const visitRm = pgTable(
  "visit_rm",
  {
    visitId: uuid("visit_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    ticketId: uuid("ticket_id"),
    kind: text("kind", { enum: ["preventa", "soporte", "preventiva"] }).notNull(),
    /** Upserted by visita.checkin (§19 M9) and visita.checkout; a visit counts as done only with checkout. */
    checkinAt: ts("checkin_at"),
    checkoutAt: ts("checkout_at"),
    durationMin: integer("duration_min"),
    onsiteDueAt: ts("onsite_due_at"),
    onsiteOk: boolean("onsite_ok"),
    billableExtra: boolean("billable_extra").notNull().default(false),
    ...stamps,
  },
  (t) => [index("visit_rm_account_idx").on(t.accountId, t.checkoutAt), index("visit_rm_account_checkin_idx").on(t.accountId, t.checkinAt)],
);

export const alertRm = pgTable(
  "alert_rm",
  {
    alertId: text("alert_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    hostname: text("hostname").notNull(),
    kind: text("kind").notNull(),
    at: ts("at").notNull(),
    resolvedAt: ts("resolved_at"),
    resolvedBy: text("resolved_by", { enum: ["rmm", "tecnico"] }),
    simulated: boolean("simulated").notNull(),
    ...stamps,
  },
  (t) => [index("alert_rm_account_idx").on(t.accountId, t.at)],
);

export const linkIncidentRm = pgTable(
  "link_incident_rm",
  {
    incidentId: uuid("incident_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    siteName: text("site_name").notNull(),
    downAt: ts("down_at").notNull(),
    upAt: ts("up_at"),
    downtimeMin: integer("downtime_min"),
    ...stamps,
  },
  (t) => [index("link_incident_rm_account_idx").on(t.accountId, t.downAt)],
);

/** One row per account, Panamá day and agent (respaldo.estado daily; respaldo.fallido sets ok=false for that day). */
export const backupDayRm = pgTable(
  "backup_day_rm",
  {
    accountId: uuid("account_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    agentId: uuid("agent_id").notNull(),
    hostname: text("hostname").notNull(),
    ok: boolean("ok").notNull(),
    lastOkAt: ts("last_ok_at"),
    ...stamps,
  },
  (t) => [primaryKey({ columns: [t.accountId, t.day, t.agentId] })],
);

export const deviceCountRm = pgTable(
  "device_count_rm",
  {
    accountId: uuid("account_id").notNull(),
    period: text("period").notNull(),
    count: integer("count").notNull(),
    computedAt: ts("computed_at").notNull(),
    ...stamps,
  },
  (t) => [primaryKey({ columns: [t.accountId, t.period] })],
);

export const equipmentRm = pgTable(
  "equipment_rm",
  {
    equipmentId: uuid("equipment_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    type: text("type").notNull(),
    hostname: text("hostname").notNull(),
    status: text("status", { enum: ["activo", "retirado", "desconocido"] }).notNull(),
    source: text("source", { enum: ["manual", "rmm"] }).notNull(),
    lastEventAt: ts("last_event_at").notNull(),
    ...stamps,
  },
  (t) => [index("equipment_rm_account_idx").on(t.accountId, t.status)],
);

export const invoiceRm = pgTable(
  "invoice_rm",
  {
    invoiceId: uuid("invoice_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    number: text("number").notNull(),
    kind: text("kind").notNull(),
    period: text("period"),
    issuedAt: ts("issued_at").notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    total: money("total"),
    balance: money("balance"),
    status: text("status", { enum: ["emitida", "pagada", "vencida", "acreditada"] }).notNull(),
    pacSimulated: boolean("pac_simulated").notNull(),
    lastEventAt: ts("last_event_at").notNull(),
    ...stamps,
  },
  (t) => [index("invoice_rm_account_idx").on(t.accountId, t.issuedAt)],
);

export const creditNoteRm = pgTable(
  "credit_note_rm",
  {
    creditNoteId: uuid("credit_note_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    number: text("number").notNull(),
    issuedAt: ts("issued_at").notNull(),
    total: money("total"),
    currency: text("currency").notNull().default("USD"),
    ...stamps,
  },
  (t) => [index("credit_note_rm_account_idx").on(t.accountId, t.issuedAt)],
);

export const m365ChangeRm = pgTable(
  "m365_change_rm",
  {
    changeId: uuid("change_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    action: text("action", { enum: ["alta", "baja"] }).notNull(),
    status: text("status", { enum: ["aplicado", "fallido"] }).notNull(),
    userPrincipalName: text("user_principal_name").notNull(),
    licensedUsers: integer("licensed_users").notNull(),
    at: ts("at").notNull(),
    ...stamps,
  },
  (t) => [index("m365_change_rm_account_idx").on(t.accountId, t.at)],
);

export const ACCESS_SOURCES = ["consulta", "sesion_remota", "m365", "portal_login"] as const;
export type AccessSource = (typeof ACCESS_SOURCES)[number];

export const accessLog = pgTable(
  "access_log",
  {
    /** accessId of consulta.registrada | rmm:<rmmSessionId> | m365:<changeId> | uuidv7 (portal_login, direct). */
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("vijor"),
    accountId: uuid("account_id").notNull(),
    at: ts("at").notNull(),
    source: text("source", { enum: ACCESS_SOURCES }).notNull(),
    /** clientes|mesa|facturacion|monitoreo|notificaciones|reportes */
    producer: text("producer").notNull(),
    actorKind: text("actor_kind", { enum: ["staff", "cliente", "sistema"] }).notNull(),
    actorSub: text("actor_sub").notNull(),
    actorName: text("actor_name"),
    actorEmail: text("actor_email"),
    app: text("app", { enum: ["erp", "portal", "tecnico", "api"] }).notNull(),
    resource: text("resource").notNull(),
    resourceId: text("resource_id"),
    resourceLabel: text("resource_label"),
    action: text("action", { enum: ["consulta", "descarga", "cambio"] }).notNull(),
    /** sesion_remota: { hostname, action }; m365: { action, status, errorCode? }. Never a secret. */
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("access_log_account_at_idx").on(t.tenantId, t.accountId, t.at), index("access_log_at_idx").on(t.at)],
);

export const REPORT_STATUSES = ["pendiente", "reintento", "generado", "fallido"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const monthlyReports = pgTable(
  "monthly_reports",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    period: text("period").notNull(),
    status: text("status", { enum: REPORT_STATUSES }).notNull().default("pendiente"),
    dueAt: ts("due_at").notNull(),
    late: boolean("late").notNull().default(false),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at").notNull(),
    leaseUntil: ts("lease_until"),
    lastError: text("last_error"),
    generatedAt: ts("generated_at"),
    pdfKey: text("pdf_key"),
    sha256: text("sha256"),
    bytes: integer("bytes"),
    summary: jsonb("summary"),
    data: jsonb("data"),
    publicToken: text("public_token").notNull(),
    tokenExpiresAt: ts("token_expires_at").notNull(),
    deliveredWhatsappAt: ts("delivered_whatsapp_at"),
    deliveredEmailAt: ts("delivered_email_at"),
    deliveryErrors: jsonb("delivery_errors").$type<Record<string, string>>().notNull().default({}),
    correlationId: uuid("correlation_id").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("monthly_reports_account_period_uq").on(t.tenantId, t.accountId, t.period), index("monthly_reports_status_idx").on(t.status, t.nextAttemptAt)],
);
