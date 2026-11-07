/**
 * Response shapes of mesa (CONTRACT §4.1) and monitoreo (CONTRACT §4.4), copied — never imported from a service.
 * Keep them in sync with `services/mesa/src/http/views.ts` and `services/monitoreo/src/http/views.ts`.
 */
type Iso = string;

// ── mesa (§4.1) ─────────────────────────────────────────────────────────────
export type TicketStatus = "nuevo" | "asignado" | "en_proceso" | "esperando_cliente" | "en_sitio" | "resuelto" | "cerrado";
export type TicketKind = "incidente" | "solicitud" | "mantenimiento" | "alerta_rmm" | "enlace" | "incidente_seguridad";
/** A1 (§5.4): the quote of a billable extra visit; null in mesa = never quoted, shown as "pendiente". */
export type ExtraQuoteStatus = "pendiente" | "enviada" | "aceptada" | "rechazada" | "anulada";
/** A1 (§5.2.6): the 72-hour clock of a confirmed security incident, computed by mesa. */
export type SecurityDisplayState = "en_plazo" | "por_vencer" | "vencido" | "cerrado";
export type SecurityStage = "confirmado" | "recordatorio_24h" | "recordatorio_48h" | "alerta_66h" | "vencido";
export type SecurityDetectedBy = "cliente" | "personal" | "pista" | "monitoreo";
export type SecurityPersonalData = "si" | "no" | "por_determinar";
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
  /** A1: present on tickets with a confirmed security incident (the queue pill "72 h: quedan N h"). */
  security?: { display: SecurityDisplayState; deadlineAt: Iso; hoursLeft: number | null } | undefined;
}
/** A1 (§5.2.6): the security incident record of a ticket (72-hour clock and register). */
export interface SecurityIncidentView {
  knownAt: Iso;
  deadlineAt: Iso;
  status: "abierto" | "cerrado";
  display: SecurityDisplayState;
  hoursLeft: number | null;
  detectedBy: SecurityDetectedBy;
  personalData: SecurityPersonalData;
  summary: string | null;
  measures: string | null;
  dataCategories: string[];
  affectedEstimate: number | null;
  confirmedBy: string;
  confirmedAt: Iso;
  customerReportedAt: Iso | null;
  closedReason: "notificado_por_cliente" | "no_aplica" | null;
  closeNote: string | null;
  closedAt: Iso | null;
  notices: { stage: SecurityStage; at: Iso | null; skipped: boolean }[];
  simulated: boolean;
}
/** A1 (§5.5): `GET /sla-breaches`. */
export interface SlaBreachView {
  ticketId: string;
  number: string;
  kind: "respuesta" | "sitio";
  dueAt: Iso;
  breachedAt: Iso;
  period: string;
  published: boolean;
  simulated: boolean;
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
  /** A1 (§5.4): only on billable extra visits. */
  extraQuote?: { status: ExtraQuoteStatus; number: string | null; validUntil: Iso | null } | undefined;
  /** Phase-1 shape kept for /agenda. */
  slot: { startAt: Iso; durationMin: number } | null;
}
export interface TicketDetail extends Omit<TicketListItem, "security"> {
  /** A1: the security incident record, null when none was confirmed. */
  security: SecurityIncidentView | null;
  description: string | null;
  contractId: string | null;
  siteId: string | null;
  requester: { name: string | null; phone: string | null; email: string | null; contactId: string | null };
  customerWhatsapp: string | null;
  conversationId: string | null;
  notifyCustomer: boolean;
  classification: { rule: string; auto: boolean; overriddenBy?: string | undefined; suspectedSecurity?: string | undefined } | null;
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
  /** A1 additive. */
  securityNotices?: number | undefined;
  extraVisitsExpired?: number | undefined;
}

// ── catalogo (§2.4) ─────────────────────────────────────────────────────────
/** GET /addons (public). */
export interface AddonView {
  code: string;
  name: string;
  price: string | null;
  currency: "USD";
  billing: "mensual" | "unico";
  active: boolean;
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
  /** A1 (G13): the customer's account or service number with the carrier. */
  carrierAccountRef?: string | null | undefined;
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
  carrierClaimNumber?: string | null | undefined;
  carrierClaimNumberAt?: Iso | null | undefined;
  /** A1 (D30): set at the recovery whose downtime exceeded the threshold (one request per incident). */
  creditClaimRequestedAt?: Iso | null | undefined;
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
  /** A1 (D30): LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN, minutes. */
  creditClaimThresholdMin?: number | undefined;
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
