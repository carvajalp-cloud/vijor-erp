/**
 * Response shapes of the services (mesa CONTRACT §4.1, integraciones Phase 8 §4.1, …), copied — never imported from a
 * service. Keep them in sync with `services/mesa/src/http/views.ts` and `services/integraciones/src/http/*`.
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
  type: EquipmentType;
  hostname: string;
  serial: string | null;
  os: string | null;
  status: "activo" | "retirado" | "desconocido";
  /** Phase 8: new rows are always `manual`; `rmm` rows are history (retired by the mesa migration). */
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
  /** A2: cotizado = no list price (price is null), sales enters it per quote. */
  pricing?: "lista" | "cotizado" | undefined;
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
  /** Phase 8: `netops` = Vijor NetOps's monthly device count; `rmm` rows are history. */
  source: "rmm" | "manual" | "netops";
  approved: boolean;
  createdAt: Iso;
}

// ── Phase 8: integraciones — Vijor NetOps (CONTRACT §4.1, port 3014) ─────────
/** `ControlsView` (GET /controls) lives in `lib/flags.ts` next to the locks that read it. */
export type { ControlsView, NetopsControl } from "@/lib/flags";

/** GET /status (staff): never a secret or a URL with credentials. */
export interface IntegracionesStatus {
  envName: string;
  mode: "simulated" | "real";
  apiConfigured: boolean;
  webhookSecretStrong: boolean;
  lastWebhookAt: Iso | null;
  deliveries: { pendiente: number; rechazado24h: number; procesado24h: number };
  customers: { total: number; pendiente: number; error: number };
  controls: { reportedAt: Iso | null; stale: boolean };
  devTools: boolean;
}
export type DeliveryStatus = "pendiente" | "procesado" | "ignorado" | "rechazado" | "descartado";
/** GET /deliveries (newest first, no payload). */
export interface DeliveryView {
  id: string;
  deliveryId: string;
  event: string;
  /** A `DeliveryStatus` (kept as string: a newer service may add one). */
  status: string;
  outcome: string | null;
  receivedAt: Iso;
  attempts: number;
  nextAttemptAt: Iso | null;
  lastError: string | null;
}
/** GET /customers: the snapshot sync of each account towards NetOps. */
export interface CustomerSyncView {
  accountId: string;
  company: string;
  /** "activo" | "suspendido" | "cancelado" */
  netopsStatus: string;
  /** "pendiente" | "enviado" | "error" */
  status: string;
  pushedAt: Iso | null;
  attempts: number;
  nextAttemptAt: Iso | null;
  lastError: string | null;
}
/** GET /accounts/:accountId/netops (staff; read is recorded in the access log). */
export interface AccountNetopsView {
  sync: { status: string; pushedAt: Iso | null; lastError: string | null } | null;
  lastUsage: { period: string; usersCounted: number; devicesCounted: number; servers: number; detailUrl: string | null } | null;
  technicalReports: { period: string; url: string }[];
  openTickets: { externalId: string; ticketId: string; kind: string; severity: string; title: string; startedAt: Iso }[];
}
/** What the dev simulator `/dev/netops/*` answers: the ingest result of the signed delivery (CONTRACT §4.2). */
export interface NetopsDevResult {
  status?: string | undefined;
  deliveryId?: string | undefined;
  externalId?: string | undefined;
  /** The mesa ticket the request created (POST /dev/netops/tickets). */
  ticketId?: string | undefined;
  /** procesado / pendiente: what was done ("ticket_creado", "cliente_desconocido", …). */
  outcome?: string | undefined;
  /** descartado: why ("cuenta_no_activa", "sede_ajena", …). */
  reason?: string | undefined;
  error?: string | undefined;
  duplicado?: boolean | undefined;
  [key: string]: unknown;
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
  /** A2: links resold by Vijor (concession ASEP No. 500), one per Conecta site. */
  internetLinks?: { site: string; monthlyPrice: Money; speedMbps: number; carrier: string }[] | undefined;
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
  // A2 recalculation (POST /contracts/:id/termination-calc; the GET preview carries them too)
  templateVersion?: string | null | undefined;
  resoldSites?: { idx: number; site: string; price: Money }[] | undefined;
  total?: Money | undefined;
  breakdown?: TerminationLine[] | undefined;
  missing?: string[] | undefined;
  absorbed?: { site: string; idx: number; amount: Money; penalty: Money; installation: Money; reference?: string | undefined }[] | undefined;
}

/** A2: one line of the early-termination breakdown (facturacion `domain/early-termination.ts`). */
export interface TerminationLine {
  kind: "instalacion" | "enlace";
  idx?: number | undefined;
  site?: string | undefined;
  amount: Money;
  status: "cobrado" | "sin_cargo" | "falta_penalidad";
  reason?: string | undefined;
  basis: string;
  clause: string;
}

/** A2: what the person enters per resold site. */
export interface LinkTerminationInput {
  site: string;
  carrierPenalty: string | null;
  penaltyRef?: string | undefined;
  installationCost?: string | null | undefined;
  carrierFailures?: boolean | undefined;
  carrierFailuresNote?: string | undefined;
}

/** A2 facturacion `GET /accounts/:id/carrier-credits`. */
export interface CarrierCreditView {
  id: string;
  site: string;
  recognizedAmount: Money;
  amount: Money;
  capped: boolean;
  reference: string;
  recognizedOn: string;
  status: "pendiente" | "aplicado";
  invoiceLineId: string | null;
  createdAt: Iso;
  createdBy: string | null;
}

/** A2 mesa customer claims (`GET /claims`, `GET /tickets/:id/claim`). */
export type ClaimDisplay = "en_plazo" | "por_vencer" | "vencido" | "respondido" | "cerrado" | "escalado_asep";
export interface ClaimView {
  ticketId: string;
  ticketNumber: string;
  number: string;
  subject: string;
  accountId: string | null;
  company: string | null;
  channel: "whatsapp" | "email" | "portal" | "manual";
  category: "enlace" | "facturacion" | "calidad" | "atencion" | "otro";
  receivedAt: Iso;
  dueAt: Iso;
  status: "abierto" | "respondido" | "cerrado" | "escalado_asep";
  display: ClaimDisplay;
  businessDaysLeft: number;
  answeredOnTime: boolean | null;
  respondedAt: Iso | null;
  responseText: string | null;
  responseUrl: string | null;
  respondedBy: string | null;
  escalatedAt: Iso | null;
  escalationNote: string | null;
  closedAt: Iso | null;
  noticesSent: string[];
}
export interface ClaimCounts {
  abiertos: number;
  en_plazo: number;
  por_vencer: number;
  vencido: number;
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

// ── Phase 6: contabilidad (CONTRACT §5.1, port 3017) ─────────────────────────
export type AccountKind = "activo" | "pasivo" | "patrimonio" | "ingreso" | "gasto";
export interface ContabilidadStatus {
  envName: string;
  chartAccounts: number;
  unmappedRoles: string[];
  pendingDocuments: number;
  openPeriods: string[];
  lastClosedPeriod?: string | undefined;
  lag: { facturacion: number | null; clientes: number | null };
  oldestSourceAt?: Iso | undefined;
  itbmsRate: string;
}
export interface ChartAccount {
  id: string;
  code: string;
  name: string;
  kind: AccountKind;
  normalSide: string;
  active: boolean;
  seeded?: boolean | undefined;
  roles: string[];
  used: boolean;
}
export interface RoleMapping {
  role: string;
  label: string;
  accountId: string | null;
  accountCode?: string | undefined;
  accountName?: string | undefined;
}
export interface JournalEntryItem {
  id: string;
  number: string;
  entryDate: string;
  period: string;
  kind: "automatico" | "reverso";
  memo: string;
  late: boolean;
  simulated: boolean;
  totalDebit: string;
  totalCredit: string;
  documentNumber?: string | undefined;
  businessKey?: string | undefined;
  reversedBy?: string | undefined;
  reverses?: string | undefined;
  reason?: string | undefined;
}
export interface JournalEntryPage {
  items: JournalEntryItem[];
  next?: string | undefined;
}
export interface JournalLine {
  lineNo: number;
  accountCode: string;
  accountName: string;
  role: string;
  debit: string;
  credit: string;
  thirdPartyName?: string | undefined;
  thirdPartyRuc?: string | undefined;
  thirdPartyDv?: string | undefined;
  description: string;
}
export interface JournalEntryDetail extends JournalEntryItem {
  documentDate?: string | undefined;
  lines: JournalLine[];
  sourceDocument?: { id: string; kind: string; businessKey: string; documentNumber: string; fiscalNumber?: string | undefined; cufe?: string | undefined } | undefined;
}
export interface SourceDocumentView {
  id: string;
  businessKey: string;
  kind: "factura" | "pago" | "nota_credito" | "reembolso";
  documentNumber: string;
  fiscalNumber?: string | null | undefined;
  documentDate: string;
  period: string;
  customerName?: string | null | undefined;
  simulated: boolean;
  status: "pendiente" | "contabilizado" | "ignorado";
  errorCode: string | null;
  detail: string | null;
  missingRoles: string[];
  attempts?: number | undefined;
  entryId?: string | null | undefined;
  dismissedBy?: string | undefined;
  dismissedAt?: Iso | undefined;
  dismissReason?: string | undefined;
}
export interface PeriodView {
  period: string;
  status: "abierto" | "cerrado";
  closedAt?: Iso | undefined;
  closedBy?: string | undefined;
  /** How many times the month was closed (> 1 after a reopen and a new close). */
  closeCount?: number | undefined;
  reopenedAt?: Iso | undefined;
  reopenReason?: string | undefined;
  entries: number;
  pendingDocuments: number;
}
export interface ReceivablesReport {
  at: string;
  provisional: boolean;
  rows: { accountId: string; company: string; ruc: string | null; dv: string | null; balance: string }[];
  total: string;
}
export interface ExportLogRow {
  id: string;
  kind: string;
  fileName: string;
  provisional: boolean;
  rows: number;
  sha256: string;
  createdBy: string;
  createdAt: Iso;
  changedSinceLast: boolean;
}

// ── Phase 6: mercadeo (CONTRACT §5.2, port 3018) ─────────────────────────────
export type MessageChannel = "whatsapp" | "email";
export interface MercadeoStatus {
  envName: string;
  marketingEnabled: boolean;
  waTemplatesRequired: boolean;
  eventsSince?: Iso | undefined;
  sendWindow: string;
  activeSequences: number;
  campaignsRunning: number;
}
export type SegmentDef =
  | {
      kind: "leads";
      stages?: string[] | undefined;
      needs?: string[] | undefined;
      sources?: string[] | undefined;
      createdFrom?: string | undefined;
      createdTo?: string | undefined;
      firstChannels?: string[] | undefined;
      campaignCodes?: string[] | undefined;
      companyPrefix?: string | undefined;
    }
  | {
      kind: "cuentas";
      statuses?: string[] | undefined;
      withSupport?: boolean | undefined;
      withConecta?: boolean | undefined;
      planCodes?: string[] | undefined;
      companyPrefix?: string | undefined;
    };
export type CampaignStatus = "borrador" | "aprobada" | "programada" | "enviando" | "terminada" | "cancelada";
export interface CampaignView {
  id: string;
  code: string;
  name: string;
  status: CampaignStatus;
  channels: MessageChannel[];
  segment: SegmentDef;
  scheduledAt: Iso | null;
  approvedBy: string | null;
  approvedAt: Iso | null;
  startedAt: Iso | null;
  finishedAt: Iso | null;
  createdAt: Iso;
}
export interface CampaignMessage {
  channel: MessageChannel;
  subject?: string | undefined;
  body: string;
  waTemplateName?: string | undefined;
  waTemplateLanguage?: string | undefined;
}
export interface CampaignDetail extends CampaignView {
  messages: CampaignMessage[];
  counts: { recipients: number; sends: Record<string, number>; skipped: Record<string, number>; exclusions: Record<string, number> };
  warnings?: string[] | undefined;
}
export interface CampaignPreview {
  at: Iso;
  audience: { whatsapp: number; email: number };
  excluded: Record<string, number>;
  sample: { whatsapp?: { body: string } | undefined; email?: { subject?: string | undefined; body: string } | undefined };
  warnings: string[];
}
export interface CampaignRecipient {
  contactPointId: string;
  channel: MessageChannel;
  address: string;
  name?: string | undefined;
  company?: string | undefined;
  eligible: boolean;
  exclusion?: string | undefined;
  status?: string | undefined;
  skipReason?: string | undefined;
  error?: string | undefined;
  sentAt?: Iso | undefined;
}
export interface SequenceStep {
  ordinal: number;
  delayHours: number;
  channel: "whatsapp" | "email" | "preferido";
  subject?: string | undefined;
  body: string;
  emailBody?: string | undefined;
  waTemplateName?: string | undefined;
  waTemplateLanguage?: string | undefined;
}
export interface SequenceView {
  id: string;
  code: string;
  name: string;
  trigger: "lead_nuevo" | "cotizacion_enviada";
  active: boolean;
  maxDays: number;
  steps: SequenceStep[];
  counts: { activa: number; completada: number; detenida: number };
  warnings?: string[] | undefined;
}
export interface EnrollmentView {
  id: string;
  leadId: string;
  quoteId?: string | undefined;
  status: "activa" | "completada" | "detenida";
  stopReason?: string | undefined;
  currentStep: number;
  nextAt: Iso | null;
  enrolledAt: Iso;
  endsAt: Iso;
  name?: string | undefined;
  company?: string | undefined;
}
export interface ConsentEventView {
  status: "aceptado" | "baja";
  source: string;
  evidence?: string | undefined;
  actorName?: string | undefined;
  at: Iso;
}
export interface ContactPointView {
  id: string;
  channel: MessageChannel;
  address: string;
  status: "sin_respuesta" | "aceptado" | "baja";
  leadId?: string | undefined;
  accountId?: string | undefined;
  name?: string | undefined;
  company?: string | undefined;
  history: ConsentEventView[];
}
export interface AttributionRow {
  key: string;
  label: string;
  leads: number;
  visits: number;
  quotes: number;
  contracts: number;
  signedMonthly: string;
  invoicedNet: string;
  collected: string;
}
export interface AttributionReportView {
  model: "primer" | "ultimo";
  by: "canal" | "fuente" | "campana";
  from: string;
  to: string;
  rows: AttributionRow[];
  totals: Omit<AttributionRow, "key" | "label">;
}
export interface TouchView {
  source?: string | undefined;
  medium?: string | undefined;
  campaign?: string | undefined;
  content?: string | undefined;
  term?: string | undefined;
  referrer?: string | undefined;
  landingPath?: string | undefined;
  clickIdKind?: string | undefined;
  at?: Iso | undefined;
  channel: string;
  channelLabel: string;
}
export interface LeadAttribution {
  leadId: string;
  first?: TouchView | undefined;
  last?: TouchView | undefined;
  firstChannel: string;
  firstChannelLabel?: string | undefined;
  lastChannel: string;
  lastChannelLabel?: string | undefined;
  firstCampaign?: string | undefined;
  lastCampaign?: string | undefined;
  funnel: { visitRequested: boolean; quoteSent: boolean; contractSigned: boolean; signedMonthly?: string | undefined; invoicedNet: string; collected: string };
}
