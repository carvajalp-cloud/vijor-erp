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
  /** Phase 4 (§7.3): the account's status in mesa's read model; "suspendido" shows the pill "Cuenta suspendida". */
  accountStatus?: "activo" | "suspendido" | "cancelado" | null | undefined;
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

// ── Phase 4: facturacion (CONTRACT §7.1) ────────────────────────────────────
/** Money as the billing views send it: a decimal string (2 dp); `{ amount }` is accepted for display only. */
export type Money = string;

/** GET /status (public). */
export interface FacturacionStatus {
  envName: string;
  billingEnabled: boolean;
  paymentsMode: string; // "simulated" | "real"
  pacMode: string; // "simulated" | "real"
  gateways: string[];
  pullGateways: string[];
  countedUsersBilling: boolean;
  eventsSince: Iso | null;
  lastSweepAt: Iso | null;
  comboRule: { percent: string; active: boolean } | null;
}

/** One row of `GET /invoices` (facturacion `ViewsService.invoiceItem`). */
export interface InvoiceListItem {
  id: string;
  number: string;
  fiscalNumber?: string | null | undefined;
  accountId: string;
  company: string | null;
  kind: string;
  period: string | null;
  status: string;
  subtotal?: Money | undefined;
  discount?: Money | undefined;
  itbms?: Money | undefined;
  total: Money;
  balance: Money;
  issuedAt?: Iso | undefined;
  dueAt: Iso;
  /** §17 H8: Panamá due date (YYYY-MM-DD); derived from `dueAt` when absent. */
  dueDate?: string | null | undefined;
  overdueDays: number;
  pacSimulated: boolean | null;
  pacStatus?: string | undefined;
  cufe?: string | null | undefined;
  firstInvoice?: boolean | undefined;
  dunningPaused?: boolean | undefined;
  /** Cobranza (`overdue=true`) only. */
  dunning?: { steps: string[]; nextStep: { step: string; at: Iso } | null; noticeSentAt: Iso | null; noticeChannels: NoticeChannels } | undefined;
  accountSuspended?: boolean | undefined;
}

export interface InvoiceLineView {
  id: string;
  code: string;
  description: string;
  qty: string;
  unitPrice: Money;
  amount: Money;
  source: string;
  period: string | null;
  creditedAmount?: Money | undefined;
}

export interface PaymentView {
  id: string;
  channel: string;
  kind: string;
  attempt: number;
  status: string;
  amount: Money;
  feeEstimated?: Money | null | undefined;
  itbmsWithheld?: Money | null | undefined;
  reference?: string | null | undefined;
  errorCode?: string | null | undefined;
  errorMessage?: string | null | undefined;
  requestedAt: Iso;
  settledAt?: Iso | null | undefined;
}

export interface CreditNoteView {
  id: string;
  number: string;
  invoiceId: string;
  invoiceNumber?: string | null | undefined;
  accountId: string;
  company?: string | null | undefined;
  reason: string;
  status: string;
  subtotal?: Money | undefined;
  itbms?: Money | undefined;
  total: Money;
  issuedAt: Iso;
  cufe?: string | null | undefined;
  pacSimulated?: boolean | null | undefined;
}

export interface NoticeChannel {
  at: Iso;
  source: string; // "enviado" | "constancia"
  note?: string | undefined;
}
export interface NoticeChannels {
  whatsapp?: NoticeChannel | undefined;
  email?: NoticeChannel | undefined;
}

export interface DunningStepView {
  step: string;
  dueAt: Iso;
  doneAt: Iso;
  noticeChannels: NoticeChannels;
  noticeSentAt: Iso | null;
}

/** `GET /invoices/:id` (facturacion `ViewsService.invoiceDetail`). */
export interface InvoiceDetail extends InvoiceListItem {
  itbmsRate: string;
  subtotal: Money;
  discount: Money;
  taxable: Money;
  itbms: Money;
  issuedAt: Iso;
  guaranteeUntil: Iso | null;
  pac: {
    status: string;
    cufe: string | null;
    fiscalNumber: string | null;
    protocol: string | null;
    qrUrl: string | null;
    simulated: boolean | null;
    error: { code?: string | undefined; message?: string | undefined } | null;
    attempts: { attempt: number; outcome: string; code: string | null; message: string | null; at: Iso }[];
  };
  charge: { attempts: number; firstChargeAt: Iso | null; nextChargeAt: Iso | null };
  dunningPauseReason: string | null;
  publicUrl: string;
  pdfReady?: boolean | undefined;
  /** §17 M15: the most ITBMS the customer may still withhold (optional: shown when the service sends it). */
  maxWithholding?: Money | undefined;
  lines: InvoiceLineView[];
  payments: PaymentView[];
  creditNotes: CreditNoteView[];
  dunningSteps: DunningStepView[];
}

/** The signed snapshot (`PriceTerms` of `@vijor/events`), read only for display. */
export interface PriceTermsView {
  pricedAt: Iso;
  currency: string;
  itbmsRate: string;
  supportPlan?: { code: string; name: string; price: Money; maxUsers: number; visitsIncluded: number } | undefined;
  internetPlan?: { code: string; name: string; pricePerSite: Money } | undefined;
  extraUserPrice?: Money | undefined;
  extraVisitPrice?: Money | undefined;
  installationValue?: Money | undefined;
  installationWaived?: boolean | undefined;
  comboPercent?: string | undefined;
  slaCreditPercent?: string | undefined;
  slaCreditCapPercent?: string | undefined;
}

export interface SubscriptionComponentView {
  id: string;
  contractId: string;
  kind: string; // "soporte" | "internet"
  planCode?: string | undefined;
  planName: string;
  contractUsers: number;
  sites: string[];
  startAt: Iso;
  effectiveEndAt: Iso | null;
  status: string;
  exit: string | null;
}

export interface TerminationView {
  exit: string;
  effectiveAt: Iso;
  charge: Money;
  monthsLeft: number;
  reason: string;
  warning?: string | undefined;
  slaCreditUnapplied?: Money | undefined;
}

export interface SubscriptionView {
  id: string;
  salesContractId: string;
  contractNumber: string | null;
  templateVersion: string | null;
  priceTerms: PriceTermsView | null;
  status: string;
  warning: string | null;
  termMonths: number;
  startAt: Iso;
  endAt: Iso;
  renewedCount: number;
  components: SubscriptionComponentView[];
  termination: TerminationView | null;
}

export interface PaymentMethodView {
  id: string;
  gateway: string;
  label: string;
  status: string;
  isDefault: boolean;
  simulated: boolean;
  createdAt?: Iso | undefined;
}

export interface PaymentSetupView {
  id: string;
  reason: string;
  /** Not sent by facturacion (only open setups are listed). */
  status?: string | undefined;
  expiresAt: Iso;
  url?: string | undefined;
}

export interface SlaExitView {
  eligible: boolean;
  count90: number;
  until: Iso | null;
}

/** GET /accounts/:accountId/billing */
export interface AccountBilling {
  account: { accountId: string; company: string; status: string; billingEmail?: string | undefined; whatsapp?: string | undefined } | null;
  suspension: { id: string; suspendedAt: Iso } | null;
  balance: Money;
  subscriptions: SubscriptionView[];
  methods: PaymentMethodView[];
  openSetups: PaymentSetupView[];
  slaExit: SlaExitView;
}

/** GET /sla-breaches?accountId */
export interface BillingBreachView {
  ticketId: string;
  number: string;
  period: string;
  kinds: string[];
  breachedAt?: Iso | undefined;
  ignoredReason: string | null;
  creditAmount: Money | null;
  creditApplied: Money;
}

/** GET /contracts/:contractId/termination-preview */
export interface TerminationPreview {
  /** The exit that applies: `garantia` inside the first-month guarantee, whatever was chosen. */
  exit: string;
  effectiveAt: Iso;
  charge: Money;
  monthsLeft: number;
  reason: string;
  installationValue: Money | null;
  installationWaived: boolean;
  renewedCount: number;
  slaExit: SlaExitView;
  unservedCredit: Money;
  lastComponent: boolean;
}

// ── Phase 5: clientes Microsoft 365, reportes and the access log (CONTRACT §5.1, §5.5, §12.2) ───────────────────
/** clientes `GET /status`. */
export interface ClientesStatus {
  envName: string;
  graphMode: "real" | "simulated" | "no_disponible";
  portalMfa: boolean;
  keycloakAdminMode: string;
  m365Tenants: number;
  m365Pending: number;
}
export interface M365UserView {
  id: string;
  userPrincipalName: string;
  displayName: string;
  enabled: boolean;
  licensed: boolean;
  protected: boolean;
  source: "portal" | "erp" | "sync";
  createdAt: Iso;
}
export interface M365ChangeView {
  id: string;
  action: "alta" | "baja";
  status: "pendiente" | "aplicado" | "fallido";
  userPrincipalName: string;
  displayName: string;
  requestedByName: string | null;
  app: "portal" | "erp";
  errorCode: string | null;
  at: Iso;
}
/** clientes `GET /accounts/:id/m365` (staff variant of `M365View`). */
export interface M365StaffView {
  available: boolean;
  linked: boolean;
  domain: string | null;
  sku: { skuId: string; name: string } | null;
  licensedUsers: number;
  enabledUsers: number;
  licences: { total: number; consumed: number } | null;
  users: M365UserView[];
  changes: M365ChangeView[];
  graphMode: "real" | "simulated" | "no_disponible";
  tenantId?: string | null | undefined;
  lastSyncAt?: Iso | null | undefined;
  lastSyncError?: string | null | undefined;
  portalChangesEnabled?: boolean | undefined;
  protectedUpns?: string[] | undefined;
}
/** `GET /accounts/:id/m365/skus?msTenantId=` */
export interface M365SkuView {
  skuId: string;
  skuPartNumber: string;
  name: string;
  total: number;
  consumed: number;
}
/** Staff alta/baja answer (`POST /accounts/:id/m365/users[/:userId/disable]`). */
export interface M365ChangeResult {
  change: M365ChangeView;
  user: M365UserView | null;
  temporaryPassword?: string | undefined;
  replayed: boolean;
}
/** reportes `GET /status` (public). */
export interface ReportesStatus {
  envName: string;
  reportsEnabled: boolean;
  sendHour: number;
  lastSweepAt: Iso | null;
  nextDue: { period: string; dueAt: Iso };
  pending: number;
  failed: number;
  storageOk: boolean;
  gotenbergOk: boolean;
  lag: Record<string, number | null>;
  oldestEventAt: Record<string, Iso | null>;
}
/** notificaciones `GET /status` (the part the report lock reads). */
export interface NotificacionesStatus {
  envName: string;
  whatsappMode: string;
  emailMode: string;
}
/** reportes `GET /accounts/:id/reports`. */
export interface StaffReportView {
  id: string;
  period: string;
  periodLabel?: string | undefined;
  status: "pendiente" | "reintento" | "generado" | "fallido";
  dueAt?: Iso | undefined;
  generatedAt: Iso | null;
  late: boolean;
  attempts: number;
  error: string | null;
  deliveredWhatsappAt: Iso | null;
  deliveredEmailAt: Iso | null;
  /** Per channel (`whatsapp`, `email`): the failure text, or `sin_destinatario`. */
  deliveryErrors: Record<string, string>;
}
/** reportes `GET /accounts/:id/access-log` (same rows as the portal). */
export interface AccessLogItem {
  id: string;
  at: Iso;
  source: "consulta" | "sesion_remota" | "m365" | "portal_login";
  actor: { kind: "staff" | "cliente" | "sistema"; name: string | null; app: "erp" | "portal" | "tecnico" | "api" };
  resource: string;
  resourceLabel: string | null;
  action: "consulta" | "descarga" | "cambio";
  detail: Record<string, unknown>;
}
export interface AccessLogPage {
  items: AccessLogItem[];
  nextCursor: string | null;
}

/**
 * Spanish text of each Microsoft 365 error code (§5.1, §6, the portal's §12.1 texts in the staff voice): shared by the
 * account's Microsoft 365 tab (history) and its server actions.
 */
export const M365_ERROR: Readonly<Record<string, string>> = {
  m365_usuario_existe: "Ya existe un usuario con ese correo.",
  m365_sin_licencias: "No quedan licencias disponibles en el directorio del cliente.",
  m365_no_disponible: "Microsoft 365 no está disponible en este momento. Inténtalo más tarde.",
  m365_sin_permiso: "No tenemos permiso para hacer cambios en el Microsoft 365 del cliente.",
  m365_no_encontrado: "Microsoft no encontró ese usuario.",
  m365_error: "Microsoft no aceptó el cambio.",
  m365_en_proceso: "Estamos aplicando el cambio. Revisa la lista en unos segundos.",
};
