import { fromPanama, toPanama } from "./time.js";
import { type VisitKind, type VisitStatus, countsTowardQuota } from "./visit.js";

/**
 * Included visits per Panamá calendar month (decision 28): no rollover, pre-sale excluded,
 * the preventive visit counts. "Committed" = non-extra soporte|preventiva visits that are not
 * cancelada|no_show, always counted from `visits` (the single source of truth).
 */

const PERIOD = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTHS_ES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

function parsePeriod(period: string): { year: number; month: number } {
  const m = PERIOD.exec(period);
  if (!m) throw new Error(`invalid period ${period}`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

/** Panamá YYYY-MM. */
export function quotaPeriod(at: Date): string {
  const p = toPanama(at);
  return `${p.year}-${String(p.month).padStart(2, "0")}`;
}

/** First day 00:00 Panamá. */
export function periodStart(period: string): Date {
  const { year, month } = parsePeriod(period);
  return fromPanama(year, month, 1);
}

/** First instant of the next month (exclusive). */
export function periodEnd(period: string): Date {
  const { year, month } = parsePeriod(period);
  return fromPanama(year, month + 1, 1); // Date.UTC rolls month 13 into January
}

/** "noviembre de 2026" (ticket subjects and messages). */
export function periodLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return `${MONTHS_ES[month - 1]!} de ${year}`;
}

/** committed >= included: a new support visit beyond the plan is billable (Phase 4 quotes it). */
export function isExtraVisit(committed: number, included: number): boolean {
  return committed >= included;
}

/** Does this visit hold one of the included units of its month? */
export function countsAsCommitted(v: { kind: VisitKind; status: VisitStatus; billableExtra: boolean }): boolean {
  return countsTowardQuota(v.kind) && !v.billableExtra && v.status !== "cancelada" && v.status !== "no_show";
}

export function quotaView(
  q: { accountId: string; period: string; contractId: string | null; included: number; used: number },
  committed: number,
  extraScheduled: number,
): {
  accountId: string;
  period: string;
  contractId: string | null;
  included: number;
  used: number;
  committed: number;
  reserved: number;
  extra: number;
  available: number;
} {
  return {
    accountId: q.accountId,
    period: q.period,
    contractId: q.contractId,
    included: q.included,
    used: q.used,
    committed,
    reserved: Math.max(0, committed - q.used),
    extra: extraScheduled,
    available: Math.max(0, q.included - committed),
  };
}
