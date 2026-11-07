/**
 * Panamá keeps UTC-5 all year (no daylight saving), so local time is a fixed
 * offset — no timezone library needed. Every function here is pure.
 */
export const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000;
export const PANAMA_TZ = "America/Panama";

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  weekday: number; // 0 = Sunday … 6 = Saturday
  hour: number;
  minute: number;
}

export function toPanama(at: Date): LocalParts {
  const t = new Date(at.getTime() - PANAMA_OFFSET_MS);
  return {
    year: t.getUTCFullYear(),
    month: t.getUTCMonth() + 1,
    day: t.getUTCDate(),
    weekday: t.getUTCDay(),
    hour: t.getUTCHours(),
    minute: t.getUTCMinutes(),
  };
}

export function fromPanama(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) + PANAMA_OFFSET_MS);
}

/** YYYY-MM-DD of the Panamá calendar day. */
export function panamaDay(at: Date): string {
  const p = toPanama(at);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function addDays(at: Date, days: number): Date {
  return new Date(at.getTime() + days * 24 * 60 * 60 * 1000);
}

export function parseHHMM(s: string): { hour: number; minute: number } {
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m) throw new Error(`invalid time ${s}`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

// ---------------------------------------------------------------------------------------------------------
// Everything above is a verbatim copy of services/mesa/src/domain/time.ts (CONTRACT C7).
// monitoreo additions (CONTRACT §6.7): Panamá calendar months written "YYYY-MM" (same rule as periodSchema).
// ---------------------------------------------------------------------------------------------------------

const PERIOD = /^(\d{4})-(0[1-9]|1[0-2])$/;

function formatPeriod(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** Splits a "YYYY-MM" period; throws on anything else. */
export function parsePeriod(period: string): { year: number; month: number } {
  const m = PERIOD.exec(period);
  if (!m) throw new Error(`invalid period ${period}`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

/** "YYYY-MM" of the Panamá calendar month that contains `at`. */
export function panamaPeriod(at: Date): string {
  const p = toPanama(at);
  return formatPeriod(p.year, p.month);
}

/** The Panamá month before the one that contains `now` (default period of the monthly device count). */
export function previousPeriod(now: Date): string {
  const p = toPanama(now);
  return p.month === 1 ? formatPeriod(p.year - 1, 12) : formatPeriod(p.year, p.month - 1);
}

/** First instant (inclusive) of a Panamá month: `periodStart("2026-10")` = 2026-10-01T05:00Z. */
export function periodStart(period: string): Date {
  const { year, month } = parsePeriod(period);
  return fromPanama(year, month, 1);
}

/** Exclusive end of a Panamá month, the first instant of the next one: `periodEnd("2026-10")` = 2026-11-01T05:00Z. */
export function periodEnd(period: string): Date {
  const { year, month } = parsePeriod(period);
  return month === 12 ? fromPanama(year + 1, 1, 1) : fromPanama(year, month + 1, 1);
}
