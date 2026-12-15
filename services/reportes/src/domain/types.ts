import type { ReportSummary } from "@vijor/events";

/**
 * Input and output of the monthly report (CONTRACT §7.1, §8.1, §9). Input rows are plain read-model rows (dates as
 * `Date`, money as decimal strings with 2 dp); the model is JSON-safe (dates as strings) because it is stored as-is in
 * `monthly_reports.data` and rendered later.
 */

export interface ReportIssuer {
  /** `VIJOR_WHATSAPP_DISPLAY` (reportes env). */
  whatsappDisplay: string;
  /** `ISSUER_NAME`, `ISSUER_RUC`, `ISSUER_DV` (copied from facturacion's env). */
  name: string;
  ruc: string;
  dv: string;
}

export interface AccountRow {
  accountId: string;
  company: string;
  ruc: string | null;
  dv: string | null;
  status: string;
}

export interface ContractRow {
  contractId: string;
  kind: "soporte" | "internet" | "productos" | "servicios";
  number?: string | null | undefined;
  planName?: string | null | undefined;
  users?: number | undefined;
  visitsIncluded: number;
  startAt: Date;
  endAt: Date;
  effectiveEndAt?: Date | null | undefined;
  status: string;
}

export interface TicketRow {
  ticketId: string;
  number: string;
  kind: string;
  subject: string;
  status: string;
  openedAt: Date;
  resolvedAt: Date | null;
  closedAt: Date | null;
  slaExempt: boolean;
  responseBusinessMin: number | null;
  breachedRespuestaAt: Date | null;
  breachedSitioAt: Date | null;
}

export interface VisitRow {
  visitId: string;
  kind: "preventa" | "soporte" | "preventiva" | "instalacion";
  checkinAt: Date | null;
  checkoutAt: Date | null;
  onsiteDueAt: Date | null;
  onsiteOk: boolean | null;
  billableExtra: boolean;
}

/** The Vijor NetOps technical report of the account and period (`technical_report_rm`, last one wins). */
export interface TechnicalReportRow {
  url: string;
}

/** mesa's equipment register; since Phase 8 only `manual` rows are managed (RMM rows are history). */
export interface EquipmentRow {
  equipmentId: string;
  type: string;
  hostname: string;
  status: "activo" | "retirado" | "desconocido";
  source: "manual" | "rmm";
}

export interface InvoiceRow {
  invoiceId: string;
  number: string;
  issuedAt: Date;
  /** Panamá date "YYYY-MM-DD". */
  dueDate: string;
  total: string;
  /** As stored by reportes from facturacion events; never derived (D28). */
  balance: string;
  status: string;
}

export interface CreditNoteRow {
  creditNoteId: string;
  invoiceId: string;
  number: string;
  issuedAt: Date;
  total: string;
}

export interface M365ChangeRow {
  changeId: string;
  action: "alta" | "baja";
  status: "aplicado" | "fallido";
  userPrincipalName: string;
  licensedUsers: number;
  at: Date;
}

export interface AccessRow {
  id: string;
  at: Date;
  source: "consulta" | "sesion_remota" | "m365" | "portal_login";
  actorKind: "staff" | "cliente" | "sistema";
}

export type Freshness = "ok" | "con_retraso";

/**
 * Everything `buildReport` needs. Row scopes the application loads (all of the account, `tenant_id = env`):
 * contracts all; tickets opened before `end`; visits, credit notes and access entries of the period (extra rows are
 * filtered again); equipment current; invoices every invoice of the account (balances are account-wide); M365 changes
 * with `at < end` (the last one gives the count at the end of the month; none = tenant not linked); the NetOps
 * technical report of the period, or null when NetOps published none (Phase 8, CONTRACT §6.10).
 */
export interface ReportInput {
  account: AccountRow;
  period: string;
  generatedAt: Date;
  envName: string;
  late: boolean;
  freshness: Freshness;
  issuer: ReportIssuer;
  contracts: ContractRow[];
  tickets: TicketRow[];
  visits: VisitRow[];
  equipment: EquipmentRow[];
  invoices: InvoiceRow[];
  creditNotes: CreditNoteRow[];
  m365Changes: M365ChangeRow[];
  accessEntries: AccessRow[];
  technicalReport: TechnicalReportRow | null;
}

export interface TicketListItem {
  number: string;
  subject: string;
  status: string;
  /** Panamá date "YYYY-MM-DD". */
  openedAt: string;
}

export interface TicketMetrics {
  opened: number;
  resolved: number;
  openAtEnd: number;
  slaEligible: number;
  slaMet: number;
  slaMetPercent: number | null;
  avgFirstResponseMin: number | null;
  breaches: number;
  list: TicketListItem[];
}

export interface VisitMetrics {
  done: number;
  soporte: number;
  preventiva: number;
  extra: number;
  included: number;
  onsiteEligible: number;
  onsiteOnTime: number;
  onsiteOnTimePercent: number | null;
}

/**
 * Phase 8: the technical part of the month as the ERP sees it — tickets Vijor NetOps requested (opened in the period)
 * and the link to NetOps' own technical report (equipment, backups, alerts, link availability live there).
 */
export interface TechnicalMetrics {
  /** Tickets of kind `alerta_rmm` (label "alerta técnica") opened in the period. */
  netopsTickets: number;
  /** Tickets of kind `enlace` (internet caído) opened in the period. */
  linkTickets: number;
  report: { url: string } | null;
}

/** Active manual equipment of mesa's register (the commercial asset record). */
export interface DeviceMetrics {
  managed: number;
  byType: { type: string; label: string; count: number }[];
}

export interface IssuedInvoice {
  number: string;
  /** Panamá date "YYYY-MM-DD". */
  issuedDate: string;
  total: string;
  status: string;
}

export interface IssuedCreditNote {
  number: string;
  issuedDate: string;
  total: string;
}

export interface InvoiceMetrics {
  issued: IssuedInvoice[];
  issuedTotal: string;
  balanceDue: string;
  overdueBalance: string;
  notYetDue: string;
  creditNotes: IssuedCreditNote[];
}

export interface M365Metrics {
  /** null = no Microsoft 365 tenant linked (no change ever recorded up to the end of the period). */
  licensedUsersAtEnd: number | null;
  altas: number;
  bajas: number;
  fallidos: number;
}

export interface AccessMetrics {
  vijorAccesses: number;
  remoteSessions: number;
  portalSignIns: number;
}

/**
 * Version 2 since Phase 8 (commercial report + NetOps link). Stored v1 models are never re-rendered: every claim
 * rebuilds the model from the read models.
 */
export interface ReportModel {
  version: 2;
  period: string;
  /** "noviembre de 2026" */
  periodLabel: string;
  /** ISO instant. */
  generatedAt: string;
  /** Panamá date "YYYY-MM-DD" of generation. */
  generatedDate: string;
  /** Generated outside prod: the PDF carries the test banner. */
  testData: boolean;
  late: boolean;
  freshness: Freshness;
  account: { accountId: string; company: string; ruc: string | null; dv: string | null };
  issuer: ReportIssuer;
  tickets: TicketMetrics;
  visits: VisitMetrics;
  technical: TechnicalMetrics;
  devices: DeviceMetrics;
  invoices: InvoiceMetrics;
  /** null when the account has no Microsoft 365 tenant linked (section omitted). */
  m365: M365Metrics | null;
  access: AccessMetrics;
  summary: ReportSummary;
}
