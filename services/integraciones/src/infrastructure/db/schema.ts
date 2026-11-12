import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { ReportedControl } from "../../domain/controls.js";
import type { NetopsCustomer, RmContact, RmContract, RmSite } from "../../domain/customer.js";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (drizzle.config reads this file).
export * from "@vijor/service-kit/schema";

/**
 * integraciones tables (CONTRACT §5.1, ADR-0016). Every table has tenant_id, created_at, updated_at; mutable rows
 * also created_by/updated_by.
 */
const tstz = (name: string) => timestamp(name, { withTimezone: true });
const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};

/** clientes read model (cuenta.*, contrato.*): what the customer snapshot is built from. */
export const accountRm = pgTable("account_rm", {
  accountId: uuid("account_id").primaryKey(),
  company: text("company").notNull(),
  ruc: text("ruc").notNull(),
  dv: text("dv").notNull(),
  status: text("status", { enum: ["activo", "suspendido", "cancelado"] }).notNull(),
  whatsapp: text("whatsapp"),
  // RmContact = {name, role?, phone?, email?} ONLY: the consumer builds it field by field (allow-list), so
  // `temporaryPassword`, `keycloakUserIds`, `portalAccess` of cuenta.creada are never stored (critique m2).
  contacts: jsonb("contacts").$type<RmContact[]>().notNull().default([]),
  sites: jsonb("sites").$type<RmSite[]>().notNull().default([]),
  // merged per contractId (domain/account.ts): contrato.cancelado sets withinGuarantee/effectiveEndAt, contrato.renovado
  // sets endAt, a later snapshot never erases a known withinGuarantee.
  contracts: jsonb("contracts").$type<RmContract[]>().notNull().default([]),
  lastEventAt: tstz("last_event_at").notNull(),
  ...common,
});

/** Outbound queue of customer snapshots (§3.3, §7 push and recompute loops). */
export const customerSync = pgTable(
  "customer_sync",
  {
    accountId: uuid("account_id").primaryKey(),
    snapshot: jsonb("snapshot").$type<NetopsCustomer>().notNull(),
    /** sha256 of canonical JSON (without updatedAt) */
    hash: text("hash").notNull(),
    pushedHash: text("pushed_hash"),
    status: text("status", { enum: ["pendiente", "enviado", "error"] }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: tstz("next_attempt_at"),
    pushedAt: tstz("pushed_at"),
    lastError: text("last_error"),
    lastHttpStatus: integer("last_http_status"),
    // min(future effectiveEndAt of contracts cancelled outside the guarantee); the recompute loop rebuilds the snapshot then (B2)
    recomputeAt: tstz("recompute_at"),
    ...common,
  },
  (t) => [index("customer_sync_due_idx").on(t.status, t.nextAttemptAt), index("customer_sync_recompute_idx").on(t.recomputeAt)],
);

export const DELIVERY_STATUSES = ["procesado", "pendiente", "descartado", "ignorado", "rechazado"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** Every signed NetOps webhook delivery (idempotent by X-NetOps-Delivery); rows older than 90 days are deleted. */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey(),
    deliveryId: text("delivery_id").notNull(),
    event: text("event").notNull(),
    status: text("status", { enum: DELIVERY_STATUSES }).notNull(),
    /** e.g. "ticket_creado", "cuenta_no_activa", "cliente_desconocido" */
    outcome: text("outcome"),
    payload: jsonb("payload").$type<unknown>().notNull(),
    receivedAt: tstz("received_at").notNull(),
    signedAt: tstz("signed_at"),
    attempts: integer("attempts").notNull().default(1),
    nextAttemptAt: tstz("next_attempt_at"),
    processedAt: tstz("processed_at"),
    lastError: text("last_error"),
    simulated: boolean("simulated").notNull().default(false),
    ...common,
  },
  (t) => [
    uniqueIndex("webhook_deliveries_delivery_uq").on(t.tenantId, t.deliveryId),
    index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt),
    index("webhook_deliveries_received_idx").on(t.receivedAt),
  ],
);

/** Tickets NetOps asked for (once per NetOps id) and the mesa id pre-allocated for each. */
export const netopsTickets = pgTable(
  "netops_tickets",
  {
    externalId: text("external_id").primaryKey(),
    /** pre-allocated mesa id (uuid v7) */
    ticketId: uuid("ticket_id").notNull(),
    accountId: uuid("account_id").notNull(),
    siteId: uuid("site_id"),
    kind: text("kind").notNull(),
    severity: text("severity").notNull(),
    title: text("title").notNull(),
    startedAt: tstz("started_at").notNull(),
    status: text("status", { enum: ["abierto", "resuelto"] }).notNull().default("abierto"),
    resolvedAt: tstz("resolved_at"),
    lastUpdateAt: tstz("last_update_at"),
    simulated: boolean("simulated").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("netops_tickets_ticket_uq").on(t.ticketId), index("netops_tickets_account_idx").on(t.accountId, t.status)],
);

/** usage.monthly per account and period (devicesCounted is the billing base; users and servers informative). */
export const usageReports = pgTable(
  "usage_reports",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    period: text("period").notNull(),
    usersCounted: integer("users_counted").notNull(),
    devicesCounted: integer("devices_counted").notNull(),
    servers: integer("servers").notNull(),
    detailUrl: text("detail_url"),
    revision: integer("revision").notNull().default(1),
    lastDeliveryId: text("last_delivery_id").notNull(),
    receivedAt: tstz("received_at").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("usage_reports_account_period_uq").on(t.accountId, t.period)],
);

/** access.recorded (remote accesses audited by NetOps), once per access id. */
export const accessRecords = pgTable(
  "access_records",
  {
    accessId: text("access_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    at: tstz("at").notNull(),
    technicianId: text("technician_id").notNull(),
    technicianName: text("technician_name"),
    device: text("device").notNull(),
    action: text("action").notNull(),
    actionRaw: text("action_raw").notNull(),
    ...common,
  },
  (t) => [index("access_records_account_idx").on(t.accountId, t.at)],
);

/** carrier.claim.updated: kept for the ticket note only — never anything for billing (critique m12). */
export const carrierClaims = pgTable(
  "carrier_claims",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    siteId: uuid("site_id").notNull(),
    claimNumber: text("claim_number").notNull(),
    creditRequested: boolean("credit_requested").notNull(),
    netopsTicketId: text("netops_ticket_id"),
    noted: boolean("noted").notNull().default(false),
    receivedAt: tstz("received_at").notNull(),
    ...common,
  },
  (t) => [uniqueIndex("carrier_claims_uq").on(t.accountId, t.siteId, t.claimNumber, t.creditRequested)],
);

/** report.published: the NetOps technical report per account and month (last one wins). */
export const technicalReports = pgTable(
  "technical_reports",
  {
    accountId: uuid("account_id").notNull(),
    period: text("period").notNull(),
    url: text("url").notNull(),
    publishedAt: tstz("published_at").notNull(),
    ...common,
  },
  (t) => [primaryKey({ columns: [t.accountId, t.period] })],
);

/** One row (`id = 'netops'`): the last controls report (webhook monitoring.status, poll, or the dev simulator). */
export const netopsStatus = pgTable("netops_status", {
  id: text("id").primaryKey(),
  source: text("source", { enum: ["webhook", "poll", "simulador"] }).notNull(),
  controls: jsonb("controls").$type<ReportedControl[]>().notNull(),
  sources: jsonb("sources").$type<{ kind: string; mode: "real" | "simulated" }[]>().notNull(),
  unmonitoredSiteIds: jsonb("unmonitored_site_ids").$type<string[]>().notNull(),
  reportedAt: tstz("reported_at").notNull(),
  ...common,
});

/** dev/test only: what the SimulatedNetopsClient "sent" (GET /dev/netops/customers). */
export const simNetopsCustomers = pgTable("sim_netops_customers", {
  accountId: uuid("account_id").primaryKey(),
  body: jsonb("body").$type<NetopsCustomer>().notNull(),
  hash: text("hash").notNull(),
  puts: integer("puts").notNull().default(1),
  lastPutAt: tstz("last_put_at").notNull(),
  ...common,
});
