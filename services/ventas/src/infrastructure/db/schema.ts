import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey(),
    source: text("source", { enum: ["web", "whatsapp", "email", "manual"] }).notNull(),
    channel: text("channel").notNull(),
    stage: text("stage", { enum: ["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido"] }).notNull().default("nuevo"),
    company: text("company"),
    contactName: text("contact_name").notNull(),
    phone: text("phone"),
    email: text("email"),
    need: text("need", { enum: ["internet", "soporte", "combo", "otros"] }).notNull(),
    message: text("message"),
    attribution: jsonb("attribution"),
    /** Form-specific details: users, zone, planCode, productSlug, ip, userAgent. */
    details: jsonb("details").notNull().default({}),
    consent: boolean("consent").notNull(),
    ownerId: uuid("owner_id"),
    lostReason: text("lost_reason"),
    ...common,
  },
  (t) => [index("leads_stage_created_idx").on(t.stage, t.createdAt), index("leads_phone_idx").on(t.phone), index("leads_email_idx").on(t.email)],
);

export const leadEvents = pgTable(
  "lead_events",
  {
    id: uuid("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    data: jsonb("data"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.at)],
);

export const visitRequests = pgTable(
  "visit_requests",
  {
    id: uuid("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    wantedAt: timestamp("wanted_at", { withTimezone: true }),
    address: text("address").notNull(),
    status: text("status", { enum: ["solicitada", "confirmada", "rechazada", "cancelada"] }).notNull().default("solicitada"),
    visitId: uuid("visit_id"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    technicianName: text("technician_name"),
    rejectReason: text("reject_reason"),
    nextAvailableAt: timestamp("next_available_at", { withTimezone: true }),
    /** Capability token for the public status/cancel endpoints (the id alone is not enough). */
    token: text("token").notNull(),
    ...common,
  },
  (t) => [index("visit_requests_lead_idx").on(t.leadId), index("visit_requests_status_idx").on(t.status)],
);

/** SLOT_RM — free pre-sale slots as last published by mesa (`mesa.agenda.cupos`). Replaced whole on every snapshot. */
export const slotRm = pgTable(
  "slot_rm",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    durationMin: integer("duration_min").notNull(),
    technicianId: uuid("technician_id").notNull(),
    snapshotAt: timestamp("snapshot_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("slot_rm_start_uq").on(t.startAt)],
);

export const ventasSchema = { leads, leadEvents, visitRequests, slotRm };
