/**
 * Panamá time (CONTRACT §5.2): UTC−5 all year, no daylight saving, so local time is a constant
 * offset. Never `Date` local-time methods and never `toLocale*`: only UTC getters on shifted instants.
 */
export const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;

interface PaDate {
  year: number;
  month: number; // 1-12
  day: number;
}

function pa(at: Date): PaDate {
  const t = new Date(at.getTime() - PANAMA_OFFSET_MS);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

function fromPa(year: number, month: number, day: number, hh = 0, mm = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hh, mm) + PANAMA_OFFSET_MS);
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Parses "YYYY-MM"; throws on anything else. */
export function parsePeriod(period: string): { year: number; month: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  const month = m ? Number(m[2]) : 0;
  if (!m || month < 1 || month > 12) throw new RangeError(`invalid period ${period}`);
  return { year: Number(m[1]), month };
}

/** "YYYY-MM" of the Panamá date. */
export function periodOf(at: Date): string {
  const p = pa(at);
  return `${p.year}-${pad2(p.month)}`;
}

/** 00:00 Panamá of day 1 (05:00Z). */
export function periodStart(period: string): Date {
  const { year, month } = parsePeriod(period);
  return fromPa(year, month, 1);
}

export function nextPeriod(period: string): string {
  const { year, month } = parsePeriod(period);
  return month === 12 ? `${year + 1}-01` : `${year}-${pad2(month + 1)}`;
}

/** Exclusive end of the period: 00:00 Panamá of day 1 of the next one. */
export function periodEnd(period: string): Date {
  return periodStart(nextPeriod(period));
}

export function daysInPeriod(period: string): number {
  const { year, month } = parsePeriod(period);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 00:00 Panamá of the Panamá date of `at`. */
export function dayStartPa(at: Date): Date {
  const p = pa(at);
  return fromPa(p.year, p.month, p.day);
}

/** HH:MM Panamá on the Panamá date of `at`. */
export function atPa(at: Date, hh: number, mm: number): Date {
  const p = pa(at);
  return fromPa(p.year, p.month, p.day, hh, mm);
}

export function addDaysPa(at: Date, days: number): Date {
  return new Date(at.getTime() + days * DAY_MS);
}

/** Same rule as clientes/domain/lifecycle.ts: calendar months on the UTC date, end-of-month clamp. */
export function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last));
  return out;
}

/** "noviembre de 2026" */
export function periodLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return `${MONTHS_ES[month - 1] ?? ""} de ${year}`;
}

/** "6 de enero de 2027" (Panamá date). */
export function dateLabel(at: Date): string {
  const p = pa(at);
  return `${p.day} de ${MONTHS_ES[p.month - 1] ?? ""} de ${p.year}`;
}

/** §17 H8: the Panamá date people see for an exclusive deadline instant = Panamá date of (dueAt − 1 ms); 00:00 Panamá of it. */
export function dueDateOf(dueAt: Date): Date {
  return dayStartPa(new Date(dueAt.getTime() - 1));
}

/** "2027-01-06" (Panamá date), for event dueDate. */
export function isoDatePa(at: Date): string {
  const p = pa(at);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** §17 M8: Panamá year (document numbering). */
export function yearPa(at: Date): number {
  return pa(at).year;
}
