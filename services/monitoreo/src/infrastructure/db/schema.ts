import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables (ADR-0004).
export * from "@vijor/service-kit/schema";

const common = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
};
const stamps = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};
const tstz = (name: string) => timestamp(name, { withTimezone: true });

export interface MonitoreoSiteRm {
  siteId: string;
  name: string;
  address: string;
  onsiteCoverage: boolean;
}
export interface CountedAgent {
  agentId: string;
  rmmAgentId: string;
  hostname: string;
  lastSeenAt: string | null;
  countedForBilling: boolean;
}

/** ACCOUNT_RM (clientes.cuenta.creada|actualizada) + the RMM client mapping. */
export const accountRm = pgTable(
  "account_rm",
  {
    accountId: uuid("account_id").primaryKey(),
    company: text("company").notNull(),
    whatsapp: text("whatsapp"),
    sites: jsonb("sites").$type<MonitoreoSiteRm[]>().notNull().default([]),
    status: text("status", { enum: ["activo", "suspendido", "cancelado"] })
      .notNull()
      .default("activo"),
    rmmClientId: text("rmm_client_id"),
    /** sha256 of the sorted agent snapshot; inventario.actualizado only when it changes. */
    inventoryHash: text("inventory_hash"),
    lastEventAt: tstz("last_event_at").notNull(),
    ...stamps,
  },
  (t) => [uniqueIndex("account_rm_rmm_client_uq").on(t.rmmClientId)],
);

/** CONTRACT_RM: contracts of the account, independent of event order (internet sites, end of service). */
export const contractRm = pgTable(
  "contract_rm",
  {
    contractId: uuid("contract_id").primaryKey(),
    accountId: uuid("account_id").notNull(),
    kind: text("kind", { enum: ["soporte", "internet"] }).notNull(),
    sites: jsonb("sites").$type<string[]>().notNull().default([]),
    status: text("status", { enum: ["activo", "por_vencer", "renovado", "cancelado"] }).notNull(),
    effectiveEndAt: tstz("effective_end_at"),
    lastEventAt: tstz("last_event_at").notNull(),
    ...stamps,
  },
  (t) => [index("contract_rm_account_idx").on(t.accountId, t.kind)],
);

export const agents = pgTable(
  "agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rmmAgentId: text("rmm_agent_id").notNull(),
    /** CuentaERP custom field → agents.account_id → account_rm.rmm_client_id; null = unmapped, never counted. */
    accountId: uuid("account_id"),
    hostname: text("hostname").notNull(),
    os: text("os"),
    monitoringType: text("monitoring_type", { enum: ["server", "workstation"] }),
    serial: text("serial"),
    clientRmmId: text("client_rmm_id"),
    siteName: text("site_name"),
    lastSeenAt: tstz("last_seen_at"),
    /** Default on insert: monitoringType !== "server" (N15); ERP override. */
    countedForBilling: boolean("counted_for_billing").notNull().default(true),
    simulated: boolean("simulated").notNull().default(false),
    retiredAt: tstz("retired_at"),
    ...common,
  },
  (t) => [uniqueIndex("agents_rmm_agent_uq").on(t.rmmAgentId), index("agents_account_idx").on(t.accountId)],
);

export const alerts = pgTable(
  "alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rmmAlertId: text("rmm_alert_id").notNull(),
    agentId: uuid("agent_id").references(() => agents.id),
    accountId: uuid("account_id"),
    severity: text("severity", { enum: ["critical", "warning", "info"] }).notNull(),
    kind: text("kind").notNull(),
    message: text("message").notNull(),
    at: tstz("at").notNull(),
    resolvedAt: tstz("resolved_at"),
    /** mesa ticket id pre-allocated when alerta.critica is emitted (N1); null = no ticket. */
    ticketRef: uuid("ticket_ref"),
    resolvedEmittedAt: tstz("resolved_emitted_at"),
    simulated: boolean("simulated").notNull().default(false),
    raw: jsonb("raw"),
    ...common,
  },
  (t) => [
    uniqueIndex("alerts_rmm_alert_uq").on(t.rmmAlertId),
    index("alerts_account_open_idx").on(t.accountId, t.resolvedAt),
    index("alerts_ticket_idx").on(t.ticketRef),
  ],
);

export const deviceCounts = pgTable(
  "device_counts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").notNull(),
    period: text("period").notNull(),
    count: integer("count").notNull(),
    agents: jsonb("agents").$type<CountedAgent[]>().notNull(),
    windowEnd: tstz("window_end").notNull(),
    computedAt: tstz("computed_at").notNull(),
    payloadHash: text("payload_hash").notNull(),
    ...stamps,
  },
  (t) => [uniqueIndex("device_counts_account_period_uq").on(t.accountId, t.period)],
);

export const backupStatus = pgTable(
  "backup_status",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id),
    accountId: uuid("account_id"),
    ok: boolean("ok").notNull(),
    lastOkAt: tstz("last_ok_at"),
    lastCheckAt: tstz("last_check_at").notNull(),
    detail: text("detail"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    /** Ticket id of the current failure episode (N1); null while healthy. */
    failureTicketRef: uuid("failure_ticket_ref"),
    simulated: boolean("simulated").notNull().default(false),
    ...common,
  },
  (t) => [uniqueIndex("backup_status_agent_uq").on(t.agentId)],
);

export const linkMonitors = pgTable(
  "link_monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").notNull(),
    siteId: uuid("site_id").notNull(),
    siteName: text("site_name").notNull(),
    siteAddress: text("site_address"),
    /** http: http(s) URL; tcp: host:port */
    target: text("target").notNull(),
    method: text("method", { enum: ["http", "tcp"] }).notNull(),
    intervalSec: integer("interval_sec").notNull().default(60),
    failureThreshold: integer("failure_threshold").notNull().default(3),
    recoveryThreshold: integer("recovery_threshold").notNull().default(2),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    consecutiveSuccesses: integer("consecutive_successes").notNull().default(0),
    firstFailureAt: tstz("first_failure_at"),
    status: text("status", { enum: ["up", "down", "unknown"] })
      .notNull()
      .default("unknown"),
    lastProbeAt: tstz("last_probe_at"),
    lastChangeAt: tstz("last_change_at"),
    lastError: text("last_error"),
    lastLatencyMs: integer("last_latency_ms"),
    carrierName: text("carrier_name"),
    carrierEmail: text("carrier_email"),
    carrierPhone: text("carrier_phone"),
    circuitId: text("circuit_id"),
    /** A1 (G13): the customer's account or service number with the carrier, printed in the carrier e-mails. */
    carrierAccountRef: text("carrier_account_ref"),
    active: boolean("active").notNull().default(true),
    ...common,
  },
  (t) => [
    index("link_monitors_account_idx").on(t.accountId),
    uniqueIndex("link_monitors_site_target_uq")
      .on(t.siteId, t.target)
      .where(sql`active`),
  ],
);

export const linkIncidents = pgTable(
  "link_incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => linkMonitors.id),
    accountId: uuid("account_id").notNull(),
    siteId: uuid("site_id").notNull(),
    downAt: tstz("down_at").notNull(),
    detectedAt: tstz("detected_at").notNull(),
    upAt: tstz("up_at"),
    downtimeMin: integer("downtime_min"),
    /** mesa ticket id pre-allocated at went_down (N1). */
    ticketRef: uuid("ticket_ref").notNull(),
    /** The carrier claim was requested (to the carrier or the internal fallback, N22). */
    carrierClaimSent: boolean("carrier_claim_sent").notNull().default(false),
    reopenedCount: integer("reopened_count").notNull().default(0),
    /** A1: the carrier's claim number, typed by staff from the carrier's reply. */
    carrierClaimNumber: text("carrier_claim_number"),
    carrierClaimNumberAt: tstz("carrier_claim_number_at"),
    /** A1: set once, at the recovery whose downtime exceeded LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN. */
    creditClaimRequestedAt: tstz("credit_claim_requested_at"),
    ...common,
  },
  (t) => [
    uniqueIndex("link_incidents_open_uq")
      .on(t.monitorId)
      .where(sql`up_at is null`),
    index("link_incidents_account_idx").on(t.accountId, t.downAt),
    index("link_incidents_ticket_idx").on(t.ticketRef),
  ],
);

/** Once-per-key markers for catch-up runs (backup-check per Panamá day). */
export const jobRuns = pgTable(
  "job_runs",
  {
    job: text("job").notNull(),
    runKey: text("run_key").notNull(),
    startedAt: tstz("started_at").notNull().defaultNow(),
    finishedAt: tstz("finished_at"),
    result: jsonb("result"),
    ...stamps,
  },
  (t) => [primaryKey({ columns: [t.job, t.runKey] })],
);

/** Key/value state: "probe_control" = { failedRuns, blindSince, lastRunAt, lastOk } (N20). */
export const monitoreoSettings = pgTable("monitoreo_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  ...stamps,
});

/**
 * Phase 5 (CONTRACT §7.3, D14, F5.4): remote sessions, commands and scripts run by technicians on customer devices,
 * from the Tactical RMM audit log (real mode) or the dev simulator. One row per RMM session id; a row of an agent of no
 * active customer (or retired) is stored without event (`published` false).
 */
export const remoteAccessLog = pgTable(
  "remote_access_log",
  {
    id: uuid("id").primaryKey(),
    rmmSessionId: text("rmm_session_id").notNull(),
    accountId: uuid("account_id"), // null = agent of no active customer (stored, no event)
    agentId: uuid("agent_id"),
    rmmAgentId: text("rmm_agent_id").notNull(),
    hostname: text("hostname").notNull(),
    technicianId: text("technician_id").notNull(),
    technicianName: text("technician_name"),
    action: text("action", { enum: ["sesion_remota", "comando", "script"] }).notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    source: text("source", { enum: ["rmm", "simulado"] }).notNull(),
    published: boolean("published").notNull().default(false),
    ...common,
  },
  (t) => [
    uniqueIndex("remote_access_log_session_uq").on(t.rmmSessionId),
    index("remote_access_log_account_idx").on(t.accountId, t.at),
  ],
);

export const monitoreoSchema = {
  accountRm,
  contractRm,
  agents,
  alerts,
  deviceCounts,
  backupStatus,
  linkMonitors,
  linkIncidents,
  jobRuns,
  monitoreoSettings,
  remoteAccessLog,
};
