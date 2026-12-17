import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

export const templates = pgTable(
  "templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    locale: text("locale").notNull().default("es-PA"),
    subject: text("subject"),
    body: text("body").notNull(),
    /** Meta-approved template name for messages outside the 24-hour window (set when the real account is configured). */
    waTemplateName: text("wa_template_name"),
    version: integer("version").notNull().default(1),
    active: boolean("active").notNull().default(true),
    ...common,
  },
  (t) => [uniqueIndex("templates_code_channel_uq").on(t.tenantId, t.code, t.channel)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey(),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    /** Phone (E.164 without +) for WhatsApp, address for email. */
    waId: text("wa_id").notNull(),
    profileName: text("profile_name"),
    accountId: uuid("account_id"),
    leadId: uuid("lead_id"),
    /** The mesa ticket this WhatsApp thread currently feeds (set on mesa.ticket.creado / adoption, cleared on resuelto / cerrado). */
    openTicketId: uuid("open_ticket_id"),
    lastInAt: timestamp("last_in_at", { withTimezone: true }),
    lastOutAt: timestamp("last_out_at", { withTimezone: true }),
    ...common,
  },
  (t) => [uniqueIndex("conversations_channel_waid_uq").on(t.channel, t.waId)],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey(),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    toAddr: text("to_addr").notNull(),
    fromAddr: text("from_addr"),
    conversationId: uuid("conversation_id").references(() => conversations.id),
    templateCode: text("template_code"),
    variables: jsonb("variables"),
    subject: text("subject"),
    body: text("body").notNull(),
    status: text("status", { enum: ["queued", "held", "sent", "delivered", "read", "failed", "received"] }).notNull(),
    providerId: text("provider_id"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    correlation: jsonb("correlation").$type<Record<string, string>>().notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** Business idempotency key (§8.1); null for Phase-2 messages. */
    dedupeKey: text("dedupe_key"),
  },
  (t) => [
    index("messages_status_idx").on(t.status, t.at),
    index("messages_conversation_idx").on(t.conversationId, t.at),
    uniqueIndex("messages_provider_uq").on(t.providerId),
    uniqueIndex("messages_dedupe_uq").on(t.dedupeKey),
  ],
);

/** LEAD_RM: enough of a lead to address it (fed by ventas.lead.*). */
export const leadRm = pgTable("lead_rm", {
  leadId: uuid("lead_id").primaryKey(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  company: text("company"),
  stage: text("stage").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ACCOUNT_RM: enough of a customer to route inbound messages and address outbound ones (fed by clientes.*). */
export const accountRm = pgTable("account_rm", {
  accountId: uuid("account_id").primaryKey(),
  company: text("company").notNull(),
  whatsapp: text("whatsapp"),
  billingEmail: text("billing_email"),
  contacts: jsonb("contacts").notNull().default([]),
  status: text("status").notNull().default("activo"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Service settings written once (the replay cutovers of each consumed stream, N2). The Phase-3 row
 * `monitoreo_events_since` stays in existing databases, unused since Phase 8 (the monitoreo consumer was retired).
 */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Phase 6 (CONTRACT §7.3, D18): addresses that opted out of mercadeo messages. Applied only to `templateCode =
 * "mercadeo_mensaje"` (when queued and again when dispatched); transactional messages are never suppressed.
 * `mercadeo.consentimiento.cambiado {baja}` upserts (guard `last_event_at`), `{aceptado}` deletes when its `at` ≥
 * `last_event_at`; a WhatsApp BAJA/STOP keyword inserts directly (`source whatsapp_palabra`).
 */
export const marketingSuppressions = pgTable(
  "marketing_suppressions",
  {
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    address: text("address").notNull(),
    source: text("source", { enum: ["whatsapp_palabra", "enlace_correo", "staff"] }).notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }).notNull(),
    tenantId: text("tenant_id").notNull().default("vijor"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.channel, t.address] })],
);

export const notificacionesSchema = { templates, conversations, messages, leadRm, accountRm, settings, marketingSuppressions };

/** Phase O3.5: one inbound WhatsApp text waiting for the AI agent (idempotent by Meta message id). */
export const agentJobs = pgTable(
  "agent_jobs",
  {
    id: uuid("id").primaryKey(),
    messageId: text("message_id").notNull(),
    waId: text("wa_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    text: text("text"),
    status: text("status", { enum: ["pending", "done", "skipped", "failed"] }).notNull().default("pending"),
    outcome: text("outcome"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("agent_jobs_message_uq").on(t.messageId), index("agent_jobs_status_idx").on(t.status, t.createdAt)],
);

/** Phase O3.5: what each agent turn did and cost (micro-dollars), for the limits and the 3-month metric. */
export const agentTurns = pgTable(
  "agent_turns",
  {
    id: uuid("id").primaryKey(),
    waId: text("wa_id").notNull(),
    messageId: text("message_id").notNull(),
    action: text("action").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costMicros: integer("cost_micros").notNull().default(0),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_turns_wa_idx").on(t.waId, t.at), index("agent_turns_at_idx").on(t.at)],
);

/** Phase O3.5: a number handed to a person; the agent stays quiet until `until`. */
export const agentHandoffs = pgTable("agent_handoffs", {
  waId: text("wa_id").primaryKey(),
  until: timestamp("until", { withTimezone: true }).notNull(),
  reason: text("reason").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

/** Plan B (2026-12-17): the customer's 1–5 answer to the satisfaction question sent after a resolved ticket (one per ticket). */
export const csatResponses = pgTable("csat_responses", {
  ticketId: uuid("ticket_id").primaryKey(),
  accountId: uuid("account_id"),
  waId: text("wa_id").notNull(),
  score: integer("score").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

/** Plan C (2026-12-17): Pablo lets the AI agent answer this customer's questions (a failure still opens a ticket). */
export const agentPermissions = pgTable("agent_permissions", {
  accountId: uuid("account_id").primaryKey(),
  allowed: boolean("allowed").notNull(),
  byName: text("by_name"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});
