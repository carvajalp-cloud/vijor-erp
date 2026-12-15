/**
 * Response types of the mesa API (CONTRACT §4.1). The ERP and the PWA copy what they use into
 * their own `src/lib/types.ts`; nothing imports this file across packages.
 */

import type { SecurityStage } from "../domain/security.js";

export type { KpiReport } from "../domain/kpi.js";

export type Iso = string;
export type TicketStatus = "nuevo" | "asignado" | "en_proceso" | "esperando_cliente" | "en_sitio" | "resuelto" | "cerrado";
export type TicketKind = "incidente" | "solicitud" | "mantenimiento" | "alerta_rmm" | "enlace" | "incidente_seguridad";
export type ExtraQuoteStatus = "pendiente" | "enviada" | "aceptada" | "rechazada" | "anulada";
export type SecurityDisplayState = "en_plazo" | "por_vencer" | "vencido" | "cerrado";
export type TicketChannel = "whatsapp" | "email" | "portal" | "rmm" | "manual" | "monitor";
export type TicketPriority = "baja" | "media" | "alta" | "critica";
export type VisitStatus = "confirmada" | "en_camino" | "en_sitio" | "hecha" | "no_show" | "cancelada";
export type VisitKind = "preventa" | "soporte" | "preventiva" | "instalacion";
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
  /** Phase 4 (§7.3): the account's status (`suspendido` → the ERP pill "Cuenta suspendida"); null without an account. */
  accountStatus: "activo" | "suspendido" | "cancelado" | null;
  leadId: string | null;
  assignee: { id: string; name: string } | null;
  externalRef: string | null;
  openedAt: Iso;
  updatedAt: Iso;
  resolvedAt: Iso | null;
  sla: SlaSummary;
  /** A1: present on tickets with a confirmed security incident (the ERP list pill "72 h: quedan N h"). */
  security?: { display: SecurityDisplayState; deadlineAt: Iso; hoursLeft: number | null } | undefined;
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
  /** A1 (D10): only on billable extra visits; a never-quoted visit shows "pendiente". */
  extraQuote?: { status: ExtraQuoteStatus; number: string | null; validUntil: Iso | null } | undefined;
}
/** The list's short `security` summary is replaced by the full record (A1). */
export interface TicketDetail extends Omit<TicketListItem, "security"> {
  description: string | null;
  contractId: string | null;
  siteId: string | null;
  requester: { name: string | null; phone: string | null; email: string | null; contactId: string | null };
  customerWhatsapp: string | null;
  conversationId: string | null;
  notifyCustomer: boolean;
  classification: { rule: string; auto: boolean; overriddenBy?: string | undefined; suspectedSecurity?: string | undefined } | null;
  /** A1: the security incident record (72-h clock and register), null when none was confirmed. */
  security: SecurityIncidentView | null;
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
  events: TicketEventView[]; // at asc
  visits: VisitView[]; // scheduledAt asc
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
  type: EquipmentType;
  hostname: string;
  serial: string | null;
  os: string | null;
  status: "activo" | "retirado" | "desconocido";
  /** `rmm` = history of the Phase-3 RMM sync (Phase 8: always retired); new rows are `manual`. */
  source: "manual" | "rmm";
  note: string | null;
  updatedAt: Iso;
}
export interface ScheduleVisitResult {
  visit: VisitView;
  billableExtra: boolean;
  onsiteDueAt: Iso;
  quota: QuotaView;
}
export interface VisitCommandResult {
  visitId: string;
  status: VisitStatus;
  checkinAt: Iso | null;
  checkoutAt: Iso | null;
  ticketId: string | null;
  ticketStatus: TicketStatus | null;
  quota: QuotaView | null;
  photoId?: string | undefined;
}
export interface MeResponse {
  technician: { id: string; name: string; email: string | null } | null;
  roles: string[];
}
export interface MeVisit extends VisitView {
  account: {
    id: string;
    company: string;
    whatsapp: string | null;
    contacts: { name: string; role: string | null; phone: string | null; email: string | null }[];
  } | null;
  site: { id: string; name: string; address: string } | null;
  ticket: {
    id: string;
    number: string;
    subject: string;
    status: TicketStatus;
    priority: TicketPriority;
    kind: TicketKind;
    description: string | null;
  } | null;
  equipment: EquipmentView[];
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
export interface SlaEvaluation {
  ticketId: string;
  at: Iso;
  escalated: number[];
  breached: ("respuesta" | "sitio")[];
  nextCheckAt: Iso | null;
  sla: SlaSummary;
}
export interface WatchResult {
  visitId: string;
  alerted: boolean;
  reason: "alertado" | "ya_alertado" | "con_llegada" | "dentro_de_tolerancia" | "no_aplica";
}
export interface SweepResult {
  at: Iso;
  evaluated: number;
  escalated: number;
  breached: number;
  watched: number;
  alerted: number;
  /** A1: security incident stages emitted by this sweep. */
  securityNotices: number;
  /** A1: extra visits cancelled because their quote was not accepted in time. */
  extraVisitsExpired: number;
  /** A2: customer-claim notices (por_vencer, ultimo_dia, vencido) emitted by this sweep. */
  claimNotices: number;
}
export interface PreventiveRunResult {
  period: string;
  booked: number;
  remoteOnly: number;
  skipped: { cupo_agotado: number; sin_cupo: number; ya_existe: number };
  visits: { accountId: string; ticketId: string; visitId: string; scheduledAt: Iso }[];
}
export interface DevOutboxRow {
  id: string;
  subject: string;
  occurredAt: Iso;
  publishedAt: Iso | null;
  payload: Record<string, unknown>;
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

/** `GET /technicians`, `POST /technicians`, `PUT /technicians/:id`. */
export interface TechnicianView {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
}
/** `GET /sla/policies`. */
export interface SlaPolicyView {
  code: string;
  responseMinutes: number;
  onsiteNextBusinessDay: boolean;
  escalateAtMinutes1: number;
  escalateAtMinutes2: number;
}
/** A1 (§5.2.6): the security incident of a ticket. */
export interface SecurityIncidentView {
  knownAt: Iso;
  deadlineAt: Iso;
  status: "abierto" | "cerrado";
  display: SecurityDisplayState;
  hoursLeft: number | null;
  detectedBy: "cliente" | "personal" | "pista" | "monitoreo";
  personalData: "si" | "no" | "por_determinar";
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
/** `POST /dev/tickets/:id/security/evaluate`. */
export interface SecurityEvaluation {
  ticketId: string;
  at: Iso;
  emitted: SecurityStage[];
  nextCheckAt: Iso | null;
  security: SecurityIncidentView;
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

// ── Phase 5: customer portal (CONTRACT §5.2; no staff-only data: no notes, SLA timers, escalations or assignees) ──

/** `GET /portal/tickets`. */
export interface PortalTicketItem {
  id: string;
  number: string;
  subject: string;
  status: TicketStatus;
  statusLabel: string;
  channel: TicketChannel;
  openedAt: Iso;
  resolvedAt: Iso | null;
  lastActivityAt: Iso;
}
/** A customer-visible timeline row (messages and status changes only). */
export interface PortalTicketEvent {
  id: string;
  kind: "mensaje" | "estado";
  direction: "in" | "out" | null;
  authorName: string | null;
  body: string;
  at: Iso;
}
/** `GET /portal/tickets/:id` and the answer of `POST /portal/tickets`. */
export interface PortalTicketDetail {
  id: string;
  number: string;
  subject: string;
  description: string | null;
  status: TicketStatus;
  statusLabel: string;
  openedAt: Iso;
  resolvedAt: Iso | null;
  closedAt: Iso | null;
  customerSummary: string | null;
  site: { name: string } | null;
  events: PortalTicketEvent[];
  visits: { id: string; kind: VisitKind; status: VisitStatus; scheduledAt: Iso; checkinAt: Iso | null; checkoutAt: Iso | null }[];
}
/** `POST /portal/tickets/:id/messages`. */
export interface PortalMessageView {
  id: string;
  kind: "mensaje";
  direction: "in";
  authorName: string | null;
  body: string;
  at: Iso;
}
/** `GET /portal/equipment` (`status ≠ retirado`): manual register; RMM rows are history (Phase 8). */
export interface PortalEquipmentItem {
  id: string;
  type: EquipmentType;
  typeLabel: string;
  hostname: string;
  os: string | null;
  serial: string | null;
  siteName: string | null;
  source: "manual" | "rmm";
  status: "activo" | "desconocido";
}

/** `POST /dev/visits/seed` (N39). */
export interface DevSeedVisitResult {
  visitId: string;
  ticketId: string;
  technicianId: string;
  scheduledAt: Iso;
}
