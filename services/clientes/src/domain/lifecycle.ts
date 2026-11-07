/**
 * Contract lifecycle rules (brief §7: 12-month contract, 60-day notice, auto-renewal,
 * first-month guarantee). Pure functions over dates; the service injects `now`.
 */
export const NOTICE_DAYS = 60;
export const GUARANTEE_DAYS = 30;
export const DEFAULT_SLA = { responseMin: 120, onsiteNextBusinessDay: true } as const;
/** Statuses that still bind the customer: "renovado" is open (trap #46); only "cancelado" closes a contract (at its effective end). */
export const OPEN_CONTRACT_STATUSES = ["activo", "por_vencer", "renovado"] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Active contract at instant t (CONTRACT §0): an open status, already started, and not past its effective end. */
export function activeAt(c: { status: string; startAt: Date; effectiveEndAt: Date | null }, at: Date): boolean {
  if (!(OPEN_CONTRACT_STATUSES as readonly string[]).includes(c.status)) return false;
  if (c.startAt.getTime() > at.getTime()) return false;
  return c.effectiveEndAt === null || c.effectiveEndAt.getTime() > at.getTime();
}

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

/** The stored facts that say whether a contract still binds the customer. */
export interface ContractTerm {
  status: string;
  effectiveEndAt: Date | null;
  withinGuarantee: boolean | null;
}

/**
 * The contract still binds the customer at `at`: an open status, or a cancellation outside the guarantee whose
 * effective end (the end of the term, `effectiveEnd`) is still ahead. A cancellation inside the guarantee ends the
 * service at once, whatever instant it is compared with: two cancellations committed concurrently may carry their
 * `now` in either order. mesa reads a cancelled contract the same way (trap #46).
 */
export function inForceAt(c: ContractTerm, at: Date): boolean {
  if ((OPEN_CONTRACT_STATUSES as readonly string[]).includes(c.status)) return true;
  if (c.status !== "cancelado" || c.withinGuarantee === true || c.effectiveEndAt === null) return false;
  return c.effectiveEndAt.getTime() > at.getTime();
}

/**
 * The account's service ended at `at`: it has contracts and none is in force any more. Only then does the account
 * become `cancelado`: mesa, monitoreo and notificaciones gate the service on the account status (N14, N36, trap #45),
 * so a customer who cancels outside the guarantee keeps the service until the end of the term.
 */
export function serviceEnded(contracts: readonly ContractTerm[], at: Date): boolean {
  return contracts.length > 0 && !contracts.some((c) => inForceAt(c, at));
}
