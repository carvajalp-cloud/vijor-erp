import { isBackupFailing } from "../domain/backup.js";
import type * as schema from "../infrastructure/db/index.js";

/** CONTRACT §4.4 response types (the ERP copies what it uses) and the row → view mappers. */
type Iso = string;
export interface AgentView {
  id: string;
  rmmAgentId: string;
  accountId: string | null;
  company: string | null;
  hostname: string;
  os: string | null;
  monitoringType: "server" | "workstation" | null;
  serial: string | null;
  siteName: string | null;
  lastSeenAt: Iso | null;
  countedForBilling: boolean;
  simulated: boolean;
  retiredAt: Iso | null;
}
export interface AlertView {
  id: string;
  rmmAlertId: string;
  agentId: string | null;
  accountId: string | null;
  hostname: string | null;
  severity: "critical" | "warning" | "info";
  kind: string;
  message: string;
  at: Iso;
  resolvedAt: Iso | null;
  ticketRef: string | null;
  simulated: boolean;
}
export interface BackupView {
  agentId: string;
  hostname: string;
  accountId: string | null;
  ok: boolean;
  lastOkAt: Iso | null;
  lastCheckAt: Iso;
  detail: string | null;
  consecutiveFailures: number;
  failing: boolean;
  failureTicketRef: string | null;
}
export interface DeviceCountView {
  accountId: string;
  period: string;
  count: number;
  windowEnd: Iso;
  computedAt: Iso;
  agents: { agentId: string; hostname: string; lastSeenAt: Iso | null; countedForBilling: boolean }[];
}
export interface LinkMonitorView {
  id: string;
  accountId: string;
  siteId: string;
  siteName: string;
  target: string;
  method: "http" | "tcp";
  intervalSec: number;
  failureThreshold: number;
  recoveryThreshold: number;
  status: "up" | "down" | "unknown";
  consecutiveFailures: number;
  lastProbeAt: Iso | null;
  lastChangeAt: Iso | null;
  lastError: string | null;
  lastLatencyMs: number | null;
  carrier: { name: string | null; email: string | null; phone: string | null; circuitId: string | null };
  /** A1 (G13): the customer's account or service number with the carrier. */
  carrierAccountRef: string | null;
  active: boolean;
  openIncident: { id: string; downAt: Iso; ticketRef: string } | null;
}
export interface LinkIncidentView {
  id: string;
  monitorId: string;
  accountId: string;
  siteId: string;
  downAt: Iso;
  detectedAt: Iso;
  upAt: Iso | null;
  downtimeMin: number | null;
  ticketRef: string;
  reopenedCount: number;
  /** A1 (D30): the carrier's claim number typed by staff, and when. */
  carrierClaimNumber: string | null;
  carrierClaimNumberAt: Iso | null;
  /** A1 (D30): set at the recovery whose downtime exceeded the threshold (one request per incident). */
  creditClaimRequestedAt: Iso | null;
}
export interface ProbeResultView {
  monitorId: string;
  outcome: "ok" | "fail" | "skipped";
  status: "up" | "down" | "unknown";
  transition: "down" | "up" | null;
  incidentId: string | null;
  ticketRef: string | null;
  error: string | null;
}
export interface ProbeRunResult {
  at: Iso;
  skipped?: "busy" | undefined;
  controlOk: boolean;
  probed: number;
  results: ProbeResultView[];
}
export interface MonitoreoStatus {
  mode: "real" | "simulated";
  envName: string;
  devTools: boolean;
  jobsEnabled: boolean;
  controlTarget: string;
  lastProbeRunAt: Iso | null;
  lastProbeControlOk: boolean | null;
  controlBlindSince: Iso | null;
  activeMonitors: number;
  /** A1 (D30): LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN (the ERP labels "No aplica (menos de 6 horas)"). */
  creditClaimThresholdMin: number;
  unmonitoredInternetSites: { accountId: string; company: string; site: string }[];
  rmmSyncError: string | null;
}
export interface MonitoreoAccountView {
  accountId: string;
  company: string;
  status: string;
  rmmClientId: string | null;
  sites: { siteId: string; name: string; address: string }[];
  internetSites: string[];
  unmonitoredInternetSites: string[];
  agents: number;
  openAlerts: number;
  linkMonitors: number;
}
/** CONTRACT §4.1 `DevOutboxRow`. */
export interface DevOutboxRow {
  id: string;
  subject: string;
  occurredAt: Iso;
  publishedAt: Iso | null;
  payload: Record<string, unknown>;
}

/** Phase 5 `GET /portal/monitoring` (CONTRACT §5.4): the signed-in customer's live monitoring, no staff-only data. */
export interface PortalAgentView {
  rmmAgentId: string;
  hostname: string;
  online: boolean;
  lastSeenAt: Iso | null;
  backup: { ok: boolean; lastOkAt: Iso | null } | null;
}
export interface PortalLinkView {
  siteName: string;
  state: "arriba" | "caido" | "sin_datos";
  since: Iso | null;
}
export interface PortalMonitoringView {
  simulated: boolean;
  agents: PortalAgentView[];
  links: PortalLinkView[];
}
/** Phase 5 `GET /accounts/:id/remote-access` (staff). */
export interface RemoteAccessView {
  at: Iso;
  hostname: string;
  technicianName: string;
  action: "sesion_remota" | "comando" | "script";
}

export type AgentRow = typeof schema.agents.$inferSelect;
export type RemoteAccessRow = typeof schema.remoteAccessLog.$inferSelect;
export type AlertRow = typeof schema.alerts.$inferSelect;
export type BackupRow = typeof schema.backupStatus.$inferSelect;
export type DeviceCountRow = typeof schema.deviceCounts.$inferSelect;
export type LinkMonitorRow = typeof schema.linkMonitors.$inferSelect;
export type LinkIncidentRow = typeof schema.linkIncidents.$inferSelect;

const iso = (d: Date | null): Iso | null => (d === null ? null : d.toISOString());

export function agentView(a: AgentRow, company: string | null): AgentView {
  return {
    id: a.id,
    rmmAgentId: a.rmmAgentId,
    accountId: a.accountId,
    company,
    hostname: a.hostname,
    os: a.os,
    monitoringType: a.monitoringType,
    serial: a.serial,
    siteName: a.siteName,
    lastSeenAt: iso(a.lastSeenAt),
    countedForBilling: a.countedForBilling,
    simulated: a.simulated,
    retiredAt: iso(a.retiredAt),
  };
}

export function alertView(a: AlertRow, hostname: string | null): AlertView {
  return {
    id: a.id,
    rmmAlertId: a.rmmAlertId,
    agentId: a.agentId,
    accountId: a.accountId,
    hostname,
    severity: a.severity,
    kind: a.kind,
    message: a.message,
    at: a.at.toISOString(),
    resolvedAt: iso(a.resolvedAt),
    ticketRef: a.ticketRef,
    simulated: a.simulated,
  };
}

export function backupView(b: BackupRow, hostname: string, now: Date, maxAgeHours: number): BackupView {
  return {
    agentId: b.agentId,
    hostname,
    accountId: b.accountId,
    ok: b.ok,
    lastOkAt: iso(b.lastOkAt),
    lastCheckAt: b.lastCheckAt.toISOString(),
    detail: b.detail,
    consecutiveFailures: b.consecutiveFailures,
    failing: isBackupFailing(b, now, maxAgeHours),
    failureTicketRef: b.failureTicketRef,
  };
}

export function deviceCountView(r: DeviceCountRow): DeviceCountView {
  return {
    accountId: r.accountId,
    period: r.period,
    count: r.count,
    windowEnd: r.windowEnd.toISOString(),
    computedAt: r.computedAt.toISOString(),
    agents: r.agents.map((a) => ({
      agentId: a.agentId,
      hostname: a.hostname,
      lastSeenAt: a.lastSeenAt,
      countedForBilling: a.countedForBilling,
    })),
  };
}

export function linkMonitorView(m: LinkMonitorRow, open: LinkIncidentRow | null): LinkMonitorView {
  return {
    id: m.id,
    accountId: m.accountId,
    siteId: m.siteId,
    siteName: m.siteName,
    target: m.target,
    method: m.method,
    intervalSec: m.intervalSec,
    failureThreshold: m.failureThreshold,
    recoveryThreshold: m.recoveryThreshold,
    status: m.status,
    consecutiveFailures: m.consecutiveFailures,
    lastProbeAt: iso(m.lastProbeAt),
    lastChangeAt: iso(m.lastChangeAt),
    lastError: m.lastError,
    lastLatencyMs: m.lastLatencyMs,
    carrier: { name: m.carrierName, email: m.carrierEmail, phone: m.carrierPhone, circuitId: m.circuitId },
    carrierAccountRef: m.carrierAccountRef,
    active: m.active,
    openIncident: open ? { id: open.id, downAt: open.downAt.toISOString(), ticketRef: open.ticketRef } : null,
  };
}

export function linkIncidentView(i: LinkIncidentRow): LinkIncidentView {
  return {
    id: i.id,
    monitorId: i.monitorId,
    accountId: i.accountId,
    siteId: i.siteId,
    downAt: i.downAt.toISOString(),
    detectedAt: i.detectedAt.toISOString(),
    upAt: iso(i.upAt),
    downtimeMin: i.downtimeMin,
    ticketRef: i.ticketRef,
    reopenedCount: i.reopenedCount,
    carrierClaimNumber: i.carrierClaimNumber,
    carrierClaimNumberAt: iso(i.carrierClaimNumberAt),
    creditClaimRequestedAt: iso(i.creditClaimRequestedAt),
  };
}

/**
 * An agent is shown "En línea" when the RMM saw it within this window. `last_seen_at` is refreshed by `rmm-sync`
 * (every 10 min in real mode) and the webhook, so the window covers one missed sync.
 */
export const ONLINE_WINDOW_MS = 20 * 60 * 1000;

export function agentOnline(lastSeenAt: Date | null, now: Date): boolean {
  return lastSeenAt !== null && now.getTime() - lastSeenAt.getTime() <= ONLINE_WINDOW_MS;
}

/** Portal agent: backup `ok` = not failing (last result ok and recent enough, `isBackupFailing`). */
export function portalAgentView(
  a: AgentRow,
  b: BackupRow | null,
  now: Date,
  maxAgeHours: number,
): PortalAgentView {
  return {
    rmmAgentId: a.rmmAgentId,
    hostname: a.hostname,
    online: agentOnline(a.lastSeenAt, now),
    lastSeenAt: iso(a.lastSeenAt),
    backup: b ? { ok: !isBackupFailing(b, now, maxAgeHours), lastOkAt: iso(b.lastOkAt) } : null,
  };
}

export function portalLinkView(m: LinkMonitorRow): PortalLinkView {
  return {
    siteName: m.siteName,
    state: m.status === "up" ? "arriba" : m.status === "down" ? "caido" : "sin_datos",
    since: m.status === "unknown" ? null : iso(m.lastChangeAt),
  };
}

export function remoteAccessView(r: RemoteAccessRow): RemoteAccessView {
  return {
    at: r.at.toISOString(),
    hostname: r.hostname,
    technicianName: r.technicianName ?? r.technicianId,
    action: r.action,
  };
}
