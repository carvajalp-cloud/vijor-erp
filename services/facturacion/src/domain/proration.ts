import { d, money } from "./money.js";
import { DAY_MS, periodEnd, periodStart } from "./time.js";

/**
 * Proration by Panamá calendar days (CONTRACT P4, §5.3): a day is served when any part of it falls
 * inside [from, to); amount = full × served ÷ days in the month, half-up to the cent per line.
 */

/** Panamá days of `period` with any part inside [from, to) (to null = open). */
export function servedDays(period: string, from: Date, to: Date | null): number {
  const ps = periodStart(period).getTime();
  const pe = periodEnd(period).getTime();
  const lo = Math.max(ps, from.getTime());
  const hi = Math.min(pe, to === null ? pe : to.getTime());
  if (hi <= lo) return 0;
  const first = Math.floor((lo - ps) / DAY_MS);
  const last = Math.floor((hi - 1 - ps) / DAY_MS);
  return last - first + 1;
}

/** full × served ÷ days, half-up. */
export function prorate(fullAmount: string, served: number, daysInPeriod: number): string {
  if (!Number.isInteger(daysInPeriod) || daysInPeriod <= 0) throw new RangeError(`invalid days in period ${daysInPeriod}`);
  if (!Number.isInteger(served) || served < 0 || served > daysInPeriod) throw new RangeError(`invalid served days ${served} of ${daysInPeriod}`);
  if (served === daysInPeriod) return money(d(fullAmount));
  return money(d(fullAmount).mul(served).div(daysInPeriod));
}
