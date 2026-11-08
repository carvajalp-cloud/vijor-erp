/**
 * Panamá time (CONTRACT §8.2, copy of services/facturacion/src/domain/time.ts): UTC−5 all year, no daylight
 * saving, so local time is a constant offset. Never `Date` local-time methods and never `toLocale*`: only UTC
 * getters on shifted instants. Additions for mercadeo: `paParts` (send window) and `weekdayDateLabel` ({{vence}}).
 */
export const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;
const WEEKDAYS_ES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"] as const;

interface PaDate {
  year: number;
  month: number; // 1-12
  day: number;
}

function pa(at: Date): PaDate {
  const t = new Date(at.getTime() - PANAMA_OFFSET_MS);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/** The instant of a Panamá wall-clock time. */
export function fromPa(year: number, month: number, day: number, hh = 0, mm = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hh, mm) + PANAMA_OFFSET_MS);
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Panamá wall clock of `at`: weekday 0 = Sunday … 6 = Saturday, minutes since 00:00 (with fractions), ISO date. */
export function paParts(at: Date): { isoDate: string; weekday: number; minuteOfDay: number } {
  const t = new Date(at.getTime() - PANAMA_OFFSET_MS);
  const ms = t.getTime() - Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
  return {
    isoDate: `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`,
    weekday: t.getUTCDay(),
    minuteOfDay: ms / 60_000,
  };
}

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

export function addHours(at: Date, hours: number): Date {
  return new Date(at.getTime() + hours * HOUR_MS);
}

/** "2027-01-06" (Panamá date). */
export function isoDatePa(at: Date): string {
  const p = pa(at);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** 00:00 Panamá of a "YYYY-MM-DD" date; throws on anything else. */
export function parseDatePa(date: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`invalid date ${date}`);
  const [y, mo, dd] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const out = fromPa(y, mo, dd);
  if (isoDatePa(out) !== date) throw new RangeError(`invalid date ${date}`);
  return out;
}

/** "6 de enero de 2027" (Panamá date). */
export function dateLabel(at: Date): string {
  const p = pa(at);
  return `${p.day} de ${MONTHS_ES[p.month - 1] ?? ""} de ${p.year}`;
}

/** "lunes, 16 de noviembre" (Panamá date) — the {{vence}} variable of the quote reminder (§12.1). */
export function weekdayDateLabel(at: Date): string {
  const p = pa(at);
  const { weekday } = paParts(at);
  return `${WEEKDAYS_ES[weekday] ?? ""}, ${p.day} de ${MONTHS_ES[p.month - 1] ?? ""}`;
}
