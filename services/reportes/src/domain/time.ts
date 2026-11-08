/**
 * Panamá time (CONTRACT §8.1, copy of facturacion's `domain/time.ts` arithmetic): UTC−5 all year, no daylight
 * saving, so local time is a constant offset. Never `Date` local-time methods and never `toLocale*`: only UTC
 * getters on shifted instants.
 */
export const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export interface PanamaParts {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface PeriodBounds {
  /** 00:00 Panamá of day 1 (inclusive). */
  start: Date;
  /** 00:00 Panamá of day 1 of the next month (exclusive). */
  end: Date;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Wall-clock parts of `at` in Panamá. */
export function panamaParts(at: Date): PanamaParts {
  const t = new Date(at.getTime() - PANAMA_OFFSET_MS);
  return {
    year: t.getUTCFullYear(),
    month: t.getUTCMonth() + 1,
    day: t.getUTCDate(),
    hour: t.getUTCHours(),
    minute: t.getUTCMinutes(),
    second: t.getUTCSeconds(),
  };
}

/** The UTC instant of a Panamá wall-clock time. */
export function fromPanama(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) + PANAMA_OFFSET_MS);
}

/** Parses "YYYY-MM"; throws on anything else. */
export function parsePeriod(period: string): { year: number; month: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  const month = m ? Number(m[2]) : 0;
  if (!m || month < 1 || month > 12) throw new RangeError(`invalid period ${period}`);
  return { year: Number(m[1]), month };
}

/** "YYYY-MM" of the Panamá date of `at`. */
export function periodOf(at: Date): string {
  const p = panamaParts(at);
  return `${p.year}-${pad2(p.month)}`;
}

export function previousPeriod(period: string): string {
  const { year, month } = parsePeriod(period);
  return month === 1 ? `${year - 1}-12` : `${year}-${pad2(month - 1)}`;
}

export function nextPeriod(period: string): string {
  const { year, month } = parsePeriod(period);
  return month === 12 ? `${year + 1}-01` : `${year}-${pad2(month + 1)}`;
}

/** UTC instants of Panamá midnight at the start of the period and of the next one. */
export function periodBounds(period: string): PeriodBounds {
  const { year, month } = parsePeriod(period);
  const next = parsePeriod(nextPeriod(period));
  return { start: fromPanama(year, month, 1), end: fromPanama(next.year, next.month, 1) };
}

/** "YYYY-MM-DD" (Panamá date of `at`). */
export function panamaDay(at: Date): string {
  const p = panamaParts(at);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function daysIn(period: string): number {
  const { year, month } = parsePeriod(period);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `at` ∈ [start, end). Null never is. */
export function within(at: Date | null | undefined, b: PeriodBounds): at is Date {
  return at instanceof Date && at.getTime() >= b.start.getTime() && at.getTime() < b.end.getTime();
}

/** A Panamá day "YYYY-MM-DD" ∈ the period of the bounds. */
export function dayWithin(day: string, b: PeriodBounds): boolean {
  return day >= panamaDay(b.start) && day <= panamaDay(new Date(b.end.getTime() - 1));
}
