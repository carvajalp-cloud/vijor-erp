/**
 * Response types of the mesa API (CONTRACT §4.1). The ERP and the PWA copy what they use into
 * their own `src/lib/types.ts`; nothing imports this file across packages.
 */

export type Iso = string;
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
/** `POST /dev/visits/seed` (N39). */
export interface DevSeedVisitResult {
  visitId: string;
  ticketId: string;
  technicianId: string;
  scheduledAt: Iso;
}
