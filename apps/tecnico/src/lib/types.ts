/** mesa response shapes the PWA reads (copied from CONTRACT §4.1, mesa `src/http/views.ts`); never imported from a service. */
export type Iso = string;

export type TicketStatus = "nuevo" | "asignado" | "en_proceso" | "esperando_cliente" | "en_sitio" | "resuelto" | "cerrado";
export type TicketKind = "incidente" | "solicitud" | "mantenimiento" | "alerta_rmm" | "enlace" | "incidente_seguridad";
/** A1 (§5.4): the quote of a billable extra visit, as mesa tracks it from ventas' events. */
export type ExtraQuoteStatus = "pendiente" | "enviada" | "aceptada" | "rechazada" | "anulada";
export type TicketChannel = "whatsapp" | "email" | "portal" | "rmm" | "manual" | "monitor";
export type TicketPriority = "baja" | "media" | "alta" | "critica";
export type VisitStatus = "confirmada" | "en_camino" | "en_sitio" | "hecha" | "no_show" | "cancelada";
export type VisitKind = "preventa" | "soporte" | "preventiva" | "instalacion";
export const EQUIPMENT_TYPES = ["computadora", "laptop", "servidor", "router", "switch", "ap", "impresora", "ups", "camara", "otro"] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];
export type EquipmentStatus = "activo" | "retirado" | "desconocido";
export type SlaDisplayState = "exento" | "en_curso" | "en_riesgo" | "pausado" | "cumplido" | "incumplido";

/** Photos mesa accepts (§4.3): at most 5 MiB of `image/jpeg|png|webp`. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

/** mesa `RESOLUTION_CODES` (§6.4). */
export const RESOLUTION_CODES = ["resuelto_remoto", "resuelto_en_sitio", "sin_respuesta_cliente", "duplicado", "no_procede", "alerta_resuelta", "recuperado", "mantenimiento_realizado"] as const;
export type ResolutionCode = (typeof RESOLUTION_CODES)[number];
/** What a technician picks in "Resolver": `alerta_resuelta` and `recuperado` are set by the Vijor NetOps flows (integraciones, Phase 8). */
export const TECHNICIAN_RESOLUTION_CODES: readonly ResolutionCode[] = ["resuelto_en_sitio", "resuelto_remoto", "mantenimiento_realizado", "sin_respuesta_cliente", "duplicado", "no_procede"];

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
  /** null when stopped, paused or exempt. Computed server-side; the UI never does business-hours math. */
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
  slot: { startAt: Iso; durationMin: number } | null;
  /** A1 (§5.4): only on billable extra visits (`MeVisit.extraQuote`). */
  extraQuote?: { status: ExtraQuoteStatus; number?: string | null | undefined; validUntil?: Iso | null | undefined } | undefined;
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
  status: EquipmentStatus;
  /** `rmm` = history of the Phase-3 RMM sync (Phase 8: always retired); new rows are `manual`. */
  source: "manual" | "rmm";
  note: string | null;
  updatedAt: Iso;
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
  ticket: { id: string; number: string; subject: string; status: TicketStatus; priority: TicketPriority; kind: TicketKind; description: string | null } | null;
  equipment: EquipmentView[];
}

/** GET /api/sync/bootstrap (CONTRACT §10.3): mesa `GET /me`, `/me/visits`, `/me/tickets` in one answer. */
export interface Bootstrap {
  me: MeResponse;
  visits: MeVisit[];
  tickets: TicketListItem[];
  fetchedAt: Iso;
}

/** GET /api/session (CONTRACT §10.3): no token, ever. */
export interface SessionInfo {
  authenticated: boolean;
  name: string | null;
  email: string | null;
  roles: string[];
  error: string | null;
}
