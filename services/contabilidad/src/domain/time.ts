/**
 * Panamá time (CONTRACT §8.1, copy of facturacion's `time.ts`): UTC−5 all year, no daylight saving, so
 * local time is a constant offset. Never `Date` local-time methods and never `toLocale*`: only UTC
 * getters on shifted instants. Periods are Panamá calendar months "YYYY-MM"; dates are "YYYY-MM-DD".
 */
export const PA_OFFSET_MIN = -300;
export const PANAMA_OFFSET_MS = -PA_OFFSET_MIN * 60 * 1000;

/** Upper bound for every month walk (100 years): a guard, never reached by real data. */
export const MAX_PERIOD_WALK = 1200;

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;

const pad2 = (n: number): string => String(n).padStart(2, "0");

function shifted(at: Date): Date {
  return new Date(at.getTime() - PANAMA_OFFSET_MS);
}

/** Parses "YYYY-MM"; throws on anything else. */
export function parsePeriod(period: string): { year: number; month: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  const month = m ? Number(m[2]) : 0;
  if (!m || month < 1 || month > 12) throw new RangeError(`invalid period ${period}`);
  return { year: Number(m[1]), month };
}

/** True for a well-formed "YYYY-MM". */
export function isPeriod(period: string): boolean {
  try {
    parsePeriod(period);
    return true;
  } catch {
    return false;
  }
}

/** Parses "YYYY-MM-DD" (calendar-checked); throws on anything else. */
export function parseDate(date: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`invalid date ${date}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || month > 12 || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) throw new RangeError(`invalid date ${date}`);
  return { year, month, day };
}

/** "YYYY-MM-DD" of the Panamá date of an instant. */
export function paDate(at: Date): string {
  const t = shifted(at);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** "YYYY-MM" of the Panamá date of an instant. */
export function periodOf(at: Date): string {
  return paDate(at).slice(0, 7);
}

/** "YYYY-MM" of a "YYYY-MM-DD" date (validated). */
export function periodOfDate(date: string): string {
  parseDate(date);
  return date.slice(0, 7);
}

/** First day "YYYY-MM-01" of a period. */
export function firstDayOf(period: string): string {
  parsePeriod(period);
  return `${period}-01`;
}

/** 00:00 Panamá of day 1 (05:00Z). */
export function periodStart(period: string): Date {
  const { year, month } = parsePeriod(period);
  return new Date(Date.UTC(year, month - 1, 1) + PANAMA_OFFSET_MS);
}

export function nextPeriod(period: string): string {
  const { year, month } = parsePeriod(period);
  return month === 12 ? `${year + 1}-01` : `${year}-${pad2(month + 1)}`;
}

/** Exclusive end of the period: 00:00 Panamá of day 1 of the next one. */
export function periodEnd(period: string): Date {
  return periodStart(nextPeriod(period));
}

/** "noviembre de 2026" */
export function periodLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return `${MONTHS_ES[month - 1] ?? ""} de ${year}`;
}

/** Every period from `from` to `to` inclusive (empty when from > to). */
export function periodsBetween(from: string, to: string): string[] {
  parsePeriod(from);
  parsePeriod(to);
  const out: string[] = [];
  for (let p = from; p <= to; p = nextPeriod(p)) {
    out.push(p);
    if (out.length > MAX_PERIOD_WALK) throw new RangeError(`period range too long ${from}..${to}`);
  }
  return out;
}

/** "YYYY-MM" strings compare lexically; the smaller of two. */
export function minPeriod(a: string, b: string): string {
  return a <= b ? a : b;
}
