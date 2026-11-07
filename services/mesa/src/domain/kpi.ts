import { type SlaCalendar, businessMinutesBetween } from "./sla.js";

/**
 * KPI arithmetic of the help desk (A1, D31): pure helpers for `GET /stats/kpis` and the monthly
 * snapshot. The service selects the rows (Panamá month, exclusions); every number is computed here.
 */

export const ENDPOINT_TYPES = ["computadora", "laptop", "servidor"] as const;

export function isEndpoint(type: string): boolean {
  return (ENDPOINT_TYPES as readonly string[]).includes(type);
}

const sorted = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);

/** Middle value; even count → mean of the two middle values; null for []. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = sorted(values);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Nearest rank: the ⌈p/100 · n⌉-th smallest value; null for []. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = sorted(values);
  const rank = Math.min(s.length, Math.max(1, Math.ceil((p / 100) * s.length)));
  return s[rank - 1]!;
}

/** `value` rounded half-up to `dp` decimals (a tiny epsilon absorbs binary representation errors). */
export function round(value: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(value * f + Math.sign(value) * 1e-9) / f;
}

/** num / den rounded half-up to `dp`; null when den = 0. */
export function ratio(num: number, den: number, dp = 2): number | null {
  if (den === 0) return null;
  return round(num / den, dp);
}

/** Business minutes from the SLA clock start (or opened_at) to the first response, minus the paused minutes; never negative; null without a first response. */
export function firstResponseMinutes(
  t: { clockStartsAt: Date | null; openedAt: Date; firstResponseAt: Date | null; pausedMinutes: number },
  cal: SlaCalendar,
): number | null {
  if (t.firstResponseAt === null) return null;
  const start = t.clockStartsAt ?? t.openedAt;
  return Math.max(0, businessMinutesBetween(start, t.firstResponseAt, cal) - t.pausedMinutes);
}

/** (checkout − checkin) in hours, 2 dp; null when either is missing or checkout < checkin. */
export function visitHours(checkinAt: Date | null, checkoutAt: Date | null): number | null {
  if (checkinAt === null || checkoutAt === null || checkoutAt < checkinAt) return null;
  return round((checkoutAt.getTime() - checkinAt.getTime()) / 3_600_000, 2);
}

export interface KpiReport {
  period: string; // YYYY-MM (Panamá month)
  source: "live" | "snapshot";
  generatedAt: string;
  ticketsPerUser: { tickets: number; users: number; value: number | null };
  firstResponse: { count: number; avgBusinessMin: number | null; medianBusinessMin: number | null; p90BusinessMin: number | null };
  slaMet: { respuesta: { eligible: number; met: number }; sitio: { eligible: number; met: number }; pct: number | null }; // pct 0–100, 1 dp
  endpointsPerTechnician: { endpoints: number; technicians: number; value: number | null; asOf: string };
  hoursPerVisit: { visits: number; totalHours: number; avgHours: number | null; medianHours: number | null };
  excluded: { simulatedTickets: number; testAccountTickets: number };
}

/** The first-response block of a report from the per-ticket minutes. */
export function firstResponseStats(minutes: readonly number[]): KpiReport["firstResponse"] {
  const sum = minutes.reduce((a, b) => a + b, 0);
  return { count: minutes.length, avgBusinessMin: ratio(sum, minutes.length, 1), medianBusinessMin: median(minutes), p90BusinessMin: percentile(minutes, 90) };
}

/** The hours-per-visit block of a report from the per-visit hours. */
export function hoursStats(hours: readonly number[]): KpiReport["hoursPerVisit"] {
  const total = round(
    hours.reduce((a, b) => a + b, 0),
    2,
  );
  const med = median(hours);
  return { visits: hours.length, totalHours: total, avgHours: ratio(total, hours.length, 2), medianHours: med === null ? null : round(med, 2) };
}

/** % of SLA promises met (1 dp), null without eligible tickets. */
export function slaPct(r: { eligible: number; met: number }, s: { eligible: number; met: number }): number | null {
  return ratio((r.met + s.met) * 100, r.eligible + s.eligible, 1);
}
