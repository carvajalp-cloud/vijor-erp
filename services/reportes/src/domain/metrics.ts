import { contractInForce } from "./eligibility.js";
import { EQUIPMENT_TYPE_ORDER, equipmentTypeLabel } from "./format.js";
import { isPositive, meanRounded, minus, percent1, sum } from "./money.js";
import { MINUTE_MS, type PeriodBounds, dayWithin, panamaDay, within } from "./time.js";
import type {
  AccessMetrics,
  AccessRow,
  AlertMetrics,
  AlertRow,
  BackupDayRow,
  BackupMetrics,
  ContractRow,
  CreditNoteRow,
  DeviceMetrics,
  EquipmentRow,
  InvoiceMetrics,
  InvoiceRow,
  LinkIncidentRow,
  M365ChangeRow,
  M365Metrics,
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

/**
 * Critical alerts raised in the period (simulated alerts count: they are the dev data) and link incidents that
 * overlap it; the downtime of each incident is clipped to the period and an open one runs until `end`.
 */
export function alertMetrics(alerts: readonly AlertRow[], incidents: readonly LinkIncidentRow[], b: PeriodBounds): AlertMetrics {
  const critical = alerts.filter((a) => within(a.at, b));
  const overlapping = incidents.filter((i) => i.downAt.getTime() < b.end.getTime() && (i.upAt === null || i.upAt.getTime() > b.start.getTime()));
  const downtimeMs = overlapping.reduce((ms, i) => {
    const from = Math.max(i.downAt.getTime(), b.start.getTime());
    const to = Math.min(i.upAt?.getTime() ?? b.end.getTime(), b.end.getTime());
    return ms + Math.max(0, to - from);
  }, 0);
  return {
    critical: critical.length,
    autoResolved: critical.filter((a) => a.resolvedBy === "rmm").length,
    linkOutages: overlapping.length,
    downtimeMin: Math.round(downtimeMs / MINUTE_MS),
  };
}

export function backupMetrics(days: readonly BackupDayRow[], b: PeriodBounds): BackupMetrics {
  const rows = days.filter((d) => dayWithin(d.day, b));
  const byDay = new Map<string, boolean>();
  for (const r of rows) byDay.set(r.day, (byDay.get(r.day) ?? true) && r.ok);
  const okDays = [...byDay.values()].filter(Boolean).length;

  const byAgent = new Map<string, { hostname: string; lastDay: string; lastOkAt: Date | null; failures: number }>();
  for (const r of rows) {
    const cur = byAgent.get(r.agentId) ?? { hostname: r.hostname, lastDay: r.day, lastOkAt: null, failures: 0 };
    if (r.day >= cur.lastDay) {
      cur.hostname = r.hostname;
      cur.lastDay = r.day;
    }
    if (r.lastOkAt && (cur.lastOkAt === null || r.lastOkAt.getTime() > cur.lastOkAt.getTime())) cur.lastOkAt = r.lastOkAt;
    if (!r.ok) cur.failures += 1;
    byAgent.set(r.agentId, cur);
  }
  const perDevice = [...byAgent.values()]
    .map((a) => ({ hostname: a.hostname, lastOkAt: a.lastOkAt ? a.lastOkAt.toISOString() : null, failures: a.failures }))
    .sort((x, y) => x.hostname.localeCompare(y.hostname));

  return {
    devices: byAgent.size,
    daysWithData: byDay.size,
    okDays,
    okPercent: percent1(okDays, byDay.size),
    failures: rows.filter((r) => !r.ok).length,
    perDevice,
  };
}

/** managed = monitoreo's count of the period when there is one, else active RMM equipment; byType = active inventory. */
export function deviceMetrics(count: number | null, equipment: readonly EquipmentRow[]): DeviceMetrics {
  const active = equipment.filter((e) => e.status === "activo");
  const managed = count ?? active.filter((e) => e.source === "rmm").length;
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
