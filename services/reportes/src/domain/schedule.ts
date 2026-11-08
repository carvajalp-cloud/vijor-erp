import { MINUTE_MS, fromPanama, panamaParts, periodOf, previousPeriod } from "./time.js";

/**
 * When the monthly report is due (CONTRACT D18, §8.1): day 1 at `sendHour`:00 Panamá of the month of `now`, for the
 * previous month; weekends and holidays included. Once due it stays due for the rest of the month (catch-up) and is
 * `late` from day 2 00:00 Panamá.
 */
export interface ReportDue {
  period: string;
  dueAt: Date;
  late: boolean;
}

export function reportDue(now: Date, sendHour: number): ReportDue | null {
  if (!Number.isInteger(sendHour) || sendHour < 0 || sendHour > 23) throw new RangeError(`invalid sendHour ${sendHour}`);
  const p = panamaParts(now);
  const dueAt = fromPanama(p.year, p.month, 1, sendHour);
  if (now.getTime() < dueAt.getTime()) return null;
  const lateFrom = fromPanama(p.year, p.month, 2);
  return { period: previousPeriod(periodOf(now)), dueAt, late: now.getTime() >= lateFrom.getTime() };
}

const BACKOFF = [5, 15, 30, 60] as const;

/** Minutes to wait after failed attempt number `attempt` (1-based): 5, 15, 30, then 60 (D23). */
export function backoffMinutes(attempt: number): 5 | 15 | 30 | 60 {
  const i = Math.min(Math.max(Math.trunc(attempt), 1), BACKOFF.length) - 1;
  return BACKOFF[i] ?? 60;
}

/** Last instant the sweep waits for the event lag to drain before generating anyway (D21). */
export function freshnessDeadline(dueAt: Date, waitMin: number): Date {
  return new Date(dueAt.getTime() + waitMin * MINUTE_MS);
}
