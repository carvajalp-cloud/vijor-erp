import { boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables.
export * from "@vijor/service-kit/schema";

/**
 * mercadeo tables (CONTRACT §7.2): 13 + 4 kit = 17. Read models are fed by events only (D15); no foreign key from a
 * read model to another (streams arrive in any order). Every table carries tenant_id, created_at, updated_at; mutable
 * rows staff edit also created_by/updated_by.
 */
const stamps = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};
const by = { createdBy: text("created_by"), updatedBy: text("updated_by") };
const money = (name: string) => numeric(name, { precision: 12, scale: 2 });

export const CAMPAIGN_STATUSES = ["borrador", "aprobada", "programada", "enviando", "terminada", "cancelada"] as const;
export const CONTACT_STATUSES = ["sin_respuesta", "aceptado", "baja"] as const;
export const SEND_STATUSES = ["solicitado", "enviado", "fallido", "omitido"] as const;
export const ENROLLMENT_STATUSES = ["activa", "completada", "detenida"] as const;
export const MESSAGE_CHANNELS = ["whatsapp", "email"] as const;

export const leadRm = pgTable(
  "lead_rm",
  {
    leadId: uuid("lead_id").primaryKey(),
    source: text("source").notNull(),
    channel: text("channel").notNull(),
    need: text("need").notNull(),
    stage: text("stage").notNull(),
    contactName: text("contact_name").notNull(),
    company: text("company"),
    phone: text("phone"),
    email: text("email"),
    /** informative only: ventas sets it true for every lead (M2) */
    consent: boolean("consent").notNull(),
    /** D16: source web, or source whatsapp with envelope actor.kind = system — the basis for seguimiento */
    initiatedByContact: boolean("initiated_by_contact").notNull(),
    leadCreatedAt: timestamp("lead_created_at", { withTimezone: true }).notNull(),
    firstTouch: jsonb("first_touch"),
    lastTouch: jsonb("last_touch"),
    firstChannel: text("first_channel").notNull(),
    lastChannel: text("last_channel").notNull(),
    firstCampaign: text("first_campaign"),
    lastCampaign: text("last_campaign"),
    visitRequestedAt: timestamp("visit_requested_at", { withTimezone: true }),
    quoteSentAt: timestamp("quote_sent_at", { withTimezone: true }),
    accountId: uuid("account_id"),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }).notNull(),
    ...stamps,
  },
  (t) => [index("lead_rm_created_idx").on(t.tenantId, t.leadCreatedAt), index("lead_rm_account_idx").on(t.accountId)],
);

export const accountRm = pgTable(
  "account_rm",
  {
    accountId: uuid("account_id").primaryKey(),
    leadId: uuid("lead_id"),
    company: text("company").notNull(),
    status: text("status").notNull(),
    whatsapp: text("whatsapp"),
    billingEmail: text("billing_email"),
    /** [{ contractId, kind, planCode, status }] from cuenta.actualizada / contrato.activado|cancelado */
    contracts: jsonb("contracts").notNull().default([]),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }).notNull(),
    ...stamps,
  },
  (t) => [index("account_rm_lead_idx").on(t.leadId)],
);

export const contractRm = pgTable(
  "contract_rm",
  {
    salesContractId: uuid("sales_contract_id").primaryKey(),
    leadId: uuid("lead_id").notNull(),
    number: text("number").notNull(),
    monthlyTotal: money("monthly_total").notNull(),
    currency: text("currency").notNull().default("USD"),
    signedAt: timestamp("signed_at", { withTimezone: true }).notNull(),
    ...stamps,
  },
  (t) => [index("contract_rm_lead_idx").on(t.leadId)],
);

export const revenueRm = pgTable(
  "revenue_rm",
  {
    /** factura:<invoiceId> | nota_credito:<creditNoteId> | pago:<paymentId> | reembolso:<refundId> */
    docKey: text("doc_key").primaryKey(),
    accountId: uuid("account_id").notNull(),
    kind: text("kind", { enum: ["factura", "nota_credito", "pago", "reembolso"] }).notNull(),
    /** invoiced net (+ invoice, − credit note); 0.00 for cash rows */
    net: money("net").notNull(),
    /** collected (+ payment, − refund); 0.00 for invoice rows */
    collected: money("collected").notNull(),
    currency: text("currency").notNull().default("USD"),
    at: timestamp("at", { withTimezone: true }).notNull(),
    ...stamps,
  },
  (t) => [index("revenue_rm_account_idx").on(t.tenantId, t.accountId)],
);

export const contactPoints = pgTable(
  "contact_points",
  {
    id: uuid("id").primaryKey(),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    /** WhatsApp digits (E.164 without +) or lower-case e-mail */
    address: text("address").notNull(),
    leadId: uuid("lead_id"),
    accountId: uuid("account_id"),
    name: text("name"),
    company: text("company"),
    status: text("status", { enum: ["sin_respuesta", "aceptado", "baja"] }).notNull().default("sin_respuesta"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
    publicToken: text("public_token").notNull(),
    lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
    ...stamps,
    ...by,
  },
  (t) => [
    uniqueIndex("contact_points_address_uq").on(t.tenantId, t.channel, t.address),
    uniqueIndex("contact_points_token_uq").on(t.publicToken),
    index("contact_points_lead_idx").on(t.leadId),
    index("contact_points_account_idx").on(t.accountId),
  ],
);

export const consentEvents = pgTable(
  "consent_events",
  {
    id: uuid("id").primaryKey(),
    contactPointId: uuid("contact_point_id")
      .notNull()
      .references(() => contactPoints.id),
    status: text("status", { enum: ["aceptado", "baja"] }).notNull(),
    source: text("source", { enum: ["staff", "whatsapp_palabra", "enlace_correo"] }).notNull(),
    evidence: text("evidence"),
    actorSub: text("actor_sub"),
    actorName: text("actor_name"),
    at: timestamp("at", { withTimezone: true }).notNull(),
    ...stamps,
  },
  (t) => [index("consent_events_cp_idx").on(t.contactPointId, t.at)],
);

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    status: text("status", { enum: ["borrador", "aprobada", "programada", "enviando", "terminada", "cancelada"] }).notNull(),
    channels: jsonb("channels").$type<("whatsapp" | "email")[]>().notNull(),
    segment: jsonb("segment").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...stamps,
    ...by,
  },
  (t) => [uniqueIndex("campaigns_code_uq").on(t.tenantId, t.code), index("campaigns_status_idx").on(t.tenantId, t.status, t.scheduledAt)],
);

export const campaignMessages = pgTable(
  "campaign_messages",
  {
    id: uuid("id").primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    waTemplateName: text("wa_template_name"),
    waTemplateLanguage: text("wa_template_language"),
    ...stamps,
    ...by,
  },
  (t) => [uniqueIndex("campaign_messages_uq").on(t.campaignId, t.channel)],
);

export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    id: uuid("id").primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    contactPointId: uuid("contact_point_id")
      .notNull()
      .references(() => contactPoints.id),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    personKey: text("person_key").notNull(),
    eligible: boolean("eligible").notNull(),
    exclusion: text("exclusion"),
    sendId: uuid("send_id"),
    ...stamps,
  },
  (t) => [uniqueIndex("campaign_recipients_uq").on(t.campaignId, t.contactPointId, t.channel)],
);

export const sequences = pgTable(
  "sequences",
  {
    id: uuid("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    trigger: text("trigger", { enum: ["lead_nuevo", "cotizacion_enviada"] }).notNull(),
    active: boolean("active").notNull().default(false),
    maxDays: integer("max_days").notNull(),
    /** [{ ordinal, delayHours, channel: "whatsapp"|"email"|"preferido", subject?, body, emailBody?, waTemplateName?, waTemplateLanguage? }] (domain SequenceStep: body = WhatsApp text, subject + emailBody = e-mail version) — steps are few and edited together */
    steps: jsonb("steps").notNull(),
    ...stamps,
    ...by,
  },
  (t) => [uniqueIndex("sequences_code_uq").on(t.tenantId, t.code)],
);

export const enrollments = pgTable(
  "enrollments",
  {
    id: uuid("id").primaryKey(),
    enrollKey: text("enroll_key").notNull(),
    sequenceId: uuid("sequence_id")
      .notNull()
      .references(() => sequences.id),
    leadId: uuid("lead_id").notNull(),
    quoteId: uuid("quote_id"),
    variables: jsonb("variables").notNull().default({}),
    status: text("status", { enum: ["activa", "completada", "detenida"] }).notNull(),
    stopReason: text("stop_reason"),
    currentStep: integer("current_step").notNull().default(0),
    nextAt: timestamp("next_at", { withTimezone: true }),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    ...stamps,
  },
  (t) => [uniqueIndex("enrollments_key_uq").on(t.tenantId, t.enrollKey), index("enrollments_due_idx").on(t.status, t.nextAt), index("enrollments_lead_idx").on(t.leadId)],
);

export const sends = pgTable(
  "sends",
  {
    id: uuid("id").primaryKey(),
    dedupeKey: text("dedupe_key").notNull(),
    kind: text("kind", { enum: ["campana", "secuencia"] }).notNull(),
    purpose: text("purpose", { enum: ["seguimiento", "promocional"] }).notNull(),
    campaignId: uuid("campaign_id"),
    enrollmentId: uuid("enrollment_id"),
    stepOrdinal: integer("step_ordinal"),
    contactPointId: uuid("contact_point_id")
      .notNull()
      .references(() => contactPoints.id),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    /** §8.2.5 personKey: frequency caps count per person across channels (M6) */
    personKey: text("person_key").notNull(),
    toAddr: text("to_addr").notNull(),
    status: text("status", { enum: ["solicitado", "enviado", "fallido", "omitido"] }).notNull(),
    skipReason: text("skip_reason"),
    error: text("error"),
    /** the sweep's "now" (dev runs pass `at`): frequency caps count on it */
    logicalAt: timestamp("logical_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    ...stamps,
  },
  (t) => [
    uniqueIndex("sends_dedupe_uq").on(t.tenantId, t.dedupeKey),
    index("sends_cp_idx").on(t.contactPointId, t.logicalAt),
    index("sends_person_idx").on(t.tenantId, t.personKey, t.logicalAt),
  ],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  ...stamps,
});
