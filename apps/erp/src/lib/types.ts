/**
 * Response shapes of mesa (CONTRACT §4.1) and monitoreo (CONTRACT §4.4), copied — never imported from a service.
 * Keep them in sync with `services/mesa/src/http/views.ts` and `services/monitoreo/src/http/views.ts`.
 */
type Iso = string;

// ── mesa (§4.1) ─────────────────────────────────────────────────────────────
export type TicketStatus = "nuevo" | "asignado" | "en_proceso" | "esperando_cliente" | "en_sitio" | "resuelto" | "cerrado";
export type TicketKind = "incidente" | "solicitud" | "mantenimiento" | "alerta_rmm" | "enlace";
export type TicketChannel = "whatsapp" | "email" | "portal" | "rmm" | "manual" | "monitor";
export type TicketPriority = "baja" | "media" | "alta" | "critica";
export type VisitStatus = "confirmada" | "en_camino" | "en_sitio" | "hecha" | "no_show" | "cancelada";
export type VisitKind = "preventa" | "soporte" | "preventiva";
export type EquipmentType = "computadora" | "laptop" | "servidor" | "router" | "switch" | "ap" | "impresora" | "ups" | "camara" | "otro";
export type SlaDisplayState = "exento" | "en_curso" | "en_riesgo" | "pausado" | "cumplido" | "incumplido";

export interface SlaSummary {
  policyCode: string | null;
  exempt: boolean;
  clockStartsAt: Iso | null;
  responseDueAt: Iso | null;
  escalations: { level: number; at: Iso; firedAt: Iso | null }[];
  firstResponseAt: Iso | null;
  paused: boolean;
  pausedMinutes: number;
  elapsedBusinessMin: number;
  /** null when stopped, paused or exempt. Computed server-side (slaDisplay); the UI never does business-hours math. */
  remainingBusinessMin: number | null;
  state: SlaDisplayState;
  breached: { respuesta: Iso | null; sitio: Iso | null };
  onsiteDueAt: Iso | null;
  onsiteDeferredByCustomer: boolean;
  simulated: boolean;
}
export interface TicketListItem {
  id: string;
  number: string;
  subject: string;
  channel: TicketChannel;
  kind: TicketKind;
  priority: TicketPriority;
  status: TicketStatus;
  accountId: string | null;
  company: string | null;
  leadId: string | null;
  assignee: { id: string; name: string } | null;
  externalRef: string | null;
  openedAt: Iso;
  updatedAt: Iso;
  resolvedAt: Iso | null;
  sla: SlaSummary;
}
export interface TicketEventView {
  id: string;
  kind: "mensaje" | "nota" | "estado" | "escalado" | "sla" | "visita" | "sistema" | "adjunto";
  direction: "in" | "out" | "internal";
  body: string | null;
  data: Record<string, unknown>;
  authorKind: "cliente" | "staff" | "sistema";
  authorName: string | null;
  at: Iso;
}
export interface GeoView {
  lat: number;
  lng: number;
  accuracyM?: number | undefined;
}
export interface PhotoView {
  id: string;
  contentType: string;
  bytes: number;
  takenAt: Iso | null;
}
export interface VisitView {
  id: string;
  ticketId: string | null;
  ticketNumber: string | null;
  accountId: string | null;
  company: string | null;
  leadId: string | null;
  kind: VisitKind;
  status: VisitStatus;
  scheduledAt: Iso;
  durationMin: number;
  address: string;
  siteId: string | null;
  technician: { id: string; name: string } | null;
  checkinAt: Iso | null;
  checkinGeo: GeoView | null;
  checkoutAt: Iso | null;
  summary: string | null;
  notes: string | null;
  billableExtra: boolean;
  period: string | null;
  sinCheckinAlertedAt: Iso | null;
  photos: PhotoView[];
  /** Phase-1 shape kept for /agenda. */
  slot: { startAt: Iso; durationMin: number } | null;
}
export interface TicketDetail extends TicketListItem {
  description: string | null;
  contractId: string | null;
  siteId: string | null;
  requester: { name: string | null; phone: string | null; email: string | null; contactId: string | null };
  customerWhatsapp: string | null;
  conversationId: string | null;
  notifyCustomer: boolean;
  classification: { rule: string; auto: boolean; overriddenBy?: string | undefined } | null;
  resolutionCode: string | null;
  resolutionNote: string | null;
  customerSummary: string | null;
  closedAt: Iso | null;
  link: {
    monitorId: string;
    incidentId: string;
    target: string;
    siteName?: string | undefined;
    downAt: Iso;
    upAt?: Iso | undefined;
    downtimeMin?: number | undefined;
  } | null;
  account: { company: string; whatsapp: string | null; sites: { siteId: string; name: string; address: string; onsiteCoverage: boolean }[] } | null;
  /** at asc */
  events: TicketEventView[];
  /** scheduledAt asc */
  visits: VisitView[];
}
export interface QuotaView {
  accountId: string;
  period: string;
  contractId: string | null;
  included: number;
  used: number;
  committed: number;
  reserved: number;
  extra: number;
  available: number;
}
export interface EquipmentView {
  id: string;
  accountId: string;
  siteId: string | null;
  assetId: string | null;
  type: EquipmentType;
  hostname: string;
  serial: string | null;
  os: string | null;
  status: "activo" | "retirado" | "desconocido";
  source: "manual" | "rmm";
  note: string | null;
  lastSeenAt: Iso | null;
  updatedAt: Iso;
}
export interface ScheduleVisitResult {
  visit: VisitView;
  billableExtra: boolean;
  onsiteDueAt: Iso;
  quota: QuotaView;
}
export interface HelpdeskStats {
  open: number;
  unassigned: number;
  atRisk: number;
  breachedThisMonth: number;
  visitsToday: number;
  missingCheckins: number;
  generatedAt: Iso;
}
export interface MesaStatus {
  envName: string;
  jobsEnabled: boolean;
  storageConfigured: boolean;
  lastSweepAt: Iso | null;
  whatsappTicketsSince: Iso;
  holidaysUntil: string | null;
  holidayWarning: boolean;
  devTools: boolean;
}
/** GET /technicians (extended in Phase 3 with `email`). */
export interface TechnicianView {
  id: string;
  name: string;
  email?: string | null | undefined;
  active: boolean;
}
/** GET /equipment (the global inventory): the equipment row plus the account's company. */
export type EquipmentListItem = EquipmentView & { company: string };
/** GET /calendar (extended in Phase 3 with the holiday horizon); the Phase-1 fields are not used by the ERP. */
export interface CalendarView {
  holidaysUntil?: string | null | undefined;
  holidayWarning?: boolean | undefined;
}
export interface SweepResult {
  at: Iso;
  evaluated: number;
  escalated: number;
  breached: number;
  watched: number;
  alerted: number;
}
export interface PreventiveRunResult {
  period: string;
  booked: number;
  remoteOnly: number;
  skipped: { cupo_agotado: number; sin_cupo: number; ya_existe: number };
  visits: { accountId: string; ticketId: string; visitId: string; scheduledAt: Iso }[];
}

// ── clientes (§4.5) ─────────────────────────────────────────────────────────
/** GET /accounts/:id/user-counts (period desc). */
export interface UserCountView {
  contractId: string;
  period: string;
  counted: number;
  billed: number;
  source: "rmm" | "manual";
  approved: boolean;
  createdAt: Iso;
}

// ── monitoreo (§4.4) ────────────────────────────────────────────────────────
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
}
export interface ProbeRunResult {
  at: Iso;
  skipped?: "busy" | undefined;
  controlOk: boolean;
  probed: number;
  results: {
    monitorId: string;
    outcome: "ok" | "fail" | "skipped";
    status: "up" | "down" | "unknown";
    transition: "down" | "up" | null;
    incidentId: string | null;
    ticketRef: string | null;
    error: string | null;
  }[];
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
/** POST /jobs/device-count */
export interface DeviceCountRunResult {
  period: string;
  accounts: { accountId: string; count: number; emitted: boolean }[];
}
/** POST /jobs/backup-check */
export interface BackupCheckResult {
  checkId: string;
  checked: number;
  failing: number;
  unmapped: number;
  events: { agentId: string; ticketId: string }[];
  /** Additive (monitoreo): `busy` while another check holds its lock; `already_done` only for the daily run, never a manual one. */
  skipped?: "busy" | "already_done" | undefined;
}
/** POST /dev/rmm/alerts and /dev/rmm/alerts/:alertId/resolve */
export interface DevAlertResult {
  alertId: string;
  duplicate: boolean;
  ticketId?: string | undefined;
}
