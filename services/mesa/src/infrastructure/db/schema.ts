import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

export const technicians = pgTable("technicians", {
  id: uuid("id").primaryKey().defaultRandom(),
  keycloakUserId: text("keycloak_user_id").unique(),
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
    kind: text("kind", { enum: ["preventa", "soporte", "preventiva", "bloqueo"] }).notNull(),
    status: text("status", { enum: ["reservado", "hecho", "bloqueado"] }).notNull(),
    note: text("note"),
    ...common,
  },
  (t) => [uniqueIndex("tech_slots_technician_start_uq").on(t.technicianId, t.startAt), index("tech_slots_start_idx").on(t.startAt)],
);

export const visits = pgTable(
  "visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id"),
    /** The capacity row; removed when the visit is cancelled (FK sets this to null), `scheduledAt` keeps the history. */
    slotId: uuid("slot_id").references(() => techSlots.id, { onDelete: "set null" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    visitRequestId: uuid("visit_request_id"),
    accountId: uuid("account_id"),
    leadId: uuid("lead_id"),
    kind: text("kind", { enum: ["preventa", "soporte", "preventiva"] }).notNull(),
    status: text("status", { enum: ["confirmada", "en_camino", "en_sitio", "hecha", "no_show", "cancelada"] }).notNull(),
    address: text("address").notNull(),
    checkinAt: timestamp("checkin_at", { withTimezone: true }),
    checkinGeo: jsonb("checkin_geo"),
    checkoutAt: timestamp("checkout_at", { withTimezone: true }),
    reportKey: text("report_key"),
    billableExtra: boolean("billable_extra").notNull().default(false),
    ...common,
  },
  (t) => [uniqueIndex("visits_visit_request_uq").on(t.visitRequestId), index("visits_lead_idx").on(t.leadId), index("visits_scheduled_idx").on(t.scheduledAt)],
);

export const mesaSchema = { technicians, businessCalendar, holidays, techSlots, visits };
