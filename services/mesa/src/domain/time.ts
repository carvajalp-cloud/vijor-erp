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
