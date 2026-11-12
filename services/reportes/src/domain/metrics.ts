import { contractInForce } from "./eligibility.js";
import { EQUIPMENT_TYPE_ORDER, equipmentTypeLabel } from "./format.js";
import { isPositive, meanRounded, minus, percent1, sum } from "./money.js";
import { type PeriodBounds, panamaDay, within } from "./time.js";
import type {
  AccessMetrics,
  AccessRow,
  ContractRow,
  CreditNoteRow,
  DeviceMetrics,
  EquipmentRow,
  InvoiceMetrics,
  InvoiceRow,
  M365ChangeRow,
  M365Metrics,
  TechnicalMetrics,
  TechnicalReportRow,
  TicketMetrics,
  TicketRow,
  VisitMetrics,
  VisitRow,
} from "./types.js";

/** Report metrics (CONTRACT §8.1). Pure: plain rows in, plain numbers/strings out; money only through money.ts. */

const TICKET_LIST_MAX = 10;
const SECURITY_KIND = "incidente_seguridad";

const notBefore = (at: Date | null, end: Date): boolean => at === null || at.getTime() >= end.getTime();

export function ticketMetrics(rows: readonly TicketRow[], b: PeriodBounds): TicketMetrics {
  const openedRows = rows.filter((t) => within(t.openedAt, b));
  const resolvedRows = rows.filter((t) => within(t.resolvedAt, b));
  const openAtEnd = rows.filter((t) => t.openedAt.getTime() < b.end.getTime() && notBefore(t.resolvedAt, b.end) && notBefore(t.closedAt, b.end)).length;

  const eligible = resolvedRows.filter((t) => !t.slaExempt && t.kind !== SECURITY_KIND && t.responseBusinessMin !== null);
  const met = eligible.filter((t) => t.breachedRespuestaAt === null).length;
  const breaches = rows.reduce((n, t) => n + (within(t.breachedRespuestaAt, b) ? 1 : 0) + (within(t.breachedSitioAt, b) ? 1 : 0), 0);

  const list = [...openedRows]
    .sort((x, y) => y.openedAt.getTime() - x.openedAt.getTime() || y.number.localeCompare(x.number))
    .slice(0, TICKET_LIST_MAX)
    .map((t) => ({ number: t.number, subject: t.subject, status: t.status, openedAt: panamaDay(t.openedAt) }));

  return {
    opened: openedRows.length,
    resolved: resolvedRows.length,
    openAtEnd,
    slaEligible: eligible.length,
    slaMet: met,
    slaMetPercent: percent1(met, eligible.length),
    avgFirstResponseMin: meanRounded(eligible.map((t) => t.responseBusinessMin ?? 0)),
    breaches,
    list,
  };
}

export function visitMetrics(visits: readonly VisitRow[], contracts: readonly ContractRow[], b: PeriodBounds): VisitMetrics {
  const done = visits.filter((v) => v.kind !== "preventa" && within(v.checkoutAt, b));
  const onsite = visits.filter((v) => v.kind !== "preventa" && within(v.checkinAt, b) && v.onsiteDueAt !== null);
  const onTime = onsite.filter((v) => v.onsiteOk === true).length;
  const included = contracts.filter((c) => c.kind === "soporte" && contractInForce(c, b)).reduce((n, c) => n + c.visitsIncluded, 0);
  return {
    done: done.length,
    soporte: done.filter((v) => v.kind === "soporte").length,
    preventiva: done.filter((v) => v.kind === "preventiva").length,
    extra: done.filter((v) => v.billableExtra).length,
    included,
    onsiteEligible: onsite.length,
    onsiteOnTime: onTime,
    onsiteOnTimePercent: percent1(onTime, onsite.length),
  };
}

/** mesa's ticket kinds of the tickets Vijor NetOps requests (CONTRACT D5): `enlace` (link down), `alerta_rmm` (the rest). */
export const NETOPS_TICKET_KIND = "alerta_rmm";
export const LINK_TICKET_KIND = "enlace";

/**
 * Phase 8 (CONTRACT §6.10): tickets Vijor NetOps requested and opened in the period (`alerta_rmm` / `enlace`; the
 * channel is not needed) and the NetOps technical report of the period, when NetOps published one.
 */
export function technicalMetrics(tickets: readonly TicketRow[], b: PeriodBounds, report: TechnicalReportRow | null): TechnicalMetrics {
  const opened = tickets.filter((t) => within(t.openedAt, b));
  return {
    netopsTickets: opened.filter((t) => t.kind === NETOPS_TICKET_KIND).length,
    linkTickets: opened.filter((t) => t.kind === LINK_TICKET_KIND).length,
    report: report ? { url: report.url } : null,
  };
}

/** Active manual equipment of mesa's register; RMM rows are history since Phase 8 and never count. */
export function devicesManaged(equipment: readonly EquipmentRow[]): EquipmentRow[] {
  return equipment.filter((e) => e.status === "activo" && e.source === "manual");
}

/** managed = active manual equipment; byType = the same rows by type (CONTRACT §6.10). */
export function deviceMetrics(equipment: readonly EquipmentRow[]): DeviceMetrics {
  const active = devicesManaged(equipment);
  const managed = active.length;
  const counts = new Map<string, number>();
  for (const e of active) {
    const type = EQUIPMENT_TYPE_ORDER.includes(e.type) ? e.type : "otro";
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const byType = EQUIPMENT_TYPE_ORDER.filter((t) => counts.has(t)).map((type) => ({ type, label: equipmentTypeLabel(type), count: counts.get(type) ?? 0 }));
  return { managed, byType };
}

/**
 * Invoices issued in the period and the account's open balance at generation (D28, §19 M11): balances are taken as
 * stored, never derived; overdue = balance of invoices whose due date is before `today` (Panamá day of generation).
 */
export function invoiceMetrics(invoices: readonly InvoiceRow[], creditNotes: readonly CreditNoteRow[], b: PeriodBounds, today: string): InvoiceMetrics {
  const issued = invoices
    .filter((i) => within(i.issuedAt, b))
    .sort((x, y) => x.issuedAt.getTime() - y.issuedAt.getTime() || x.number.localeCompare(y.number))
    .map((i) => ({ number: i.number, issuedDate: panamaDay(i.issuedAt), total: i.total, status: i.status }));
  const open = invoices.filter((i) => isPositive(i.balance));
  const balanceDue = sum(open.map((i) => i.balance));
  const overdueBalance = sum(open.filter((i) => i.dueDate < today).map((i) => i.balance));
  const notes = creditNotes
    .filter((n) => within(n.issuedAt, b))
    .sort((x, y) => x.issuedAt.getTime() - y.issuedAt.getTime() || x.number.localeCompare(y.number))
    .map((n) => ({ number: n.number, issuedDate: panamaDay(n.issuedAt), total: n.total }));
  return {
    issued,
    issuedTotal: sum(issued.map((i) => i.total)),
    balanceDue,
    overdueBalance,
    notYetDue: minus(balanceDue, overdueBalance),
    creditNotes: notes,
  };
}

/** The licensed-user count after the last change before `end` (null = never linked) and the changes of the period. */
export function m365Metrics(changes: readonly M365ChangeRow[], b: PeriodBounds): M365Metrics {
  const before = changes.filter((c) => c.at.getTime() < b.end.getTime());
  const last = before.reduce<M365ChangeRow | null>((acc, c) => (acc === null || c.at.getTime() >= acc.at.getTime() ? c : acc), null);
  const inPeriod = before.filter((c) => within(c.at, b));
  return {
    licensedUsersAtEnd: last ? last.licensedUsers : null,
    altas: inPeriod.filter((c) => c.status === "aplicado" && c.action === "alta").length,
    bajas: inPeriod.filter((c) => c.status === "aplicado" && c.action === "baja").length,
    fallidos: inPeriod.filter((c) => c.status === "fallido").length,
  };
}

/** vijor = an access by staff or a remote session on the customer's devices. */
export function accessMetrics(entries: readonly AccessRow[], b: PeriodBounds): AccessMetrics {
  const rows = entries.filter((e) => within(e.at, b));
  return {
    vijorAccesses: rows.filter((e) => e.actorKind === "staff" || e.source === "sesion_remota").length,
    remoteSessions: rows.filter((e) => e.source === "sesion_remota").length,
    portalSignIns: rows.filter((e) => e.source === "portal_login").length,
  };
}
