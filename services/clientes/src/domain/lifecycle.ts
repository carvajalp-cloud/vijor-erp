/**
 * Contract lifecycle rules (brief §7: 12-month contract, 60-day notice, auto-renewal,
 * first-month guarantee). Pure functions over dates; the service injects `now`.
 */
export const NOTICE_DAYS = 60;
export const GUARANTEE_DAYS = 30;
export const DEFAULT_SLA = { responseMin: 120, onsiteNextBusinessDay: true } as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last));
  return out;
}

export function daysLeft(endAt: Date, now: Date): number {
  return Math.ceil((endAt.getTime() - now.getTime()) / DAY_MS);
}

/** The 60-day notice is due once, when the end is within NOTICE_DAYS and still in the future. */
export function noticeDue(c: { endAt: Date; noticeSentAt: Date | null; status: string }, now: Date): boolean {
  if (c.status !== "activo" && c.status !== "renovado") return false;
  if (c.noticeSentAt) return false;
  const left = daysLeft(c.endAt, now);
  return left <= NOTICE_DAYS && left >= 0;
}

/** Auto-renew at the end of term unless cancelled; the new end is a full term after the old end. */
export function renewalDue(c: { endAt: Date; autoRenew: boolean; status: string }, now: Date): boolean {
  if (!c.autoRenew) return false;
  if (c.status === "cancelado") return false;
  return c.endAt.getTime() <= now.getTime();
}

export function renew(c: { endAt: Date; termMonths: number }): Date {
  return addMonths(c.endAt, c.termMonths);
}

/** Cancellation within 30 days of the start → the first month is not charged (billing issues the credit). */
export function withinGuarantee(startAt: Date, cancelledAt: Date): boolean {
  return cancelledAt.getTime() - startAt.getTime() <= GUARANTEE_DAYS * DAY_MS;
}

/** Service ends at the end of the current term, or immediately inside the guarantee. */
export function effectiveEnd(c: { startAt: Date; endAt: Date }, cancelledAt: Date): Date {
  return withinGuarantee(c.startAt, cancelledAt) ? cancelledAt : c.endAt;
}
