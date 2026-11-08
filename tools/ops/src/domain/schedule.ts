// Backup schedule in Panamá time (CONTRACT §13.1.2). Panamá is UTC−5 all year: every computation uses a fixed
// offset and the UTC accessors of Date — never the local-time methods of the host.

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** Panamá wall clock = UTC + this offset. */
export const PANAMA_OFFSET_MS = -5 * HOUR_MS;

const SET_ID = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})Z$/;

export function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** Calendar fields of an instant on the Panamá wall clock. */
export function panamaParts(at: Date): { y: number; m: number; d: number; h: number; min: number } {
  const p = new Date(at.getTime() + PANAMA_OFFSET_MS);
  return { y: p.getUTCFullYear(), m: p.getUTCMonth() + 1, d: p.getUTCDate(), h: p.getUTCHours(), min: p.getUTCMinutes() };
}

/** UTC instant of a Panamá wall-clock time (month overflow is normalised, e.g. month 13 = January of next year). */
export function fromPanama(y: number, m: number, d: number, h: number): Date {
  return new Date(Date.UTC(y, m - 1, d, h) - PANAMA_OFFSET_MS);
}

/** Set id in UTC, minute precision: "YYYY-MM-DDTHHMMZ". */
export function setIdOf(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new Error("invalid date");
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}Z`;
}

/** Inverse of setIdOf; throws `invalid set id: <id>` on a wrong shape or an impossible date. */
export function parseSetId(id: string): Date {
  const m = SET_ID.exec(id);
  if (!m) throw new Error(`invalid set id: ${id}`);
  const [y = NaN, mo = NaN, d = NaN, h = NaN, mi = NaN] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59) throw new Error(`invalid set id: ${id}`);
  return new Date(Date.UTC(y, mo - 1, d, h, mi));
}

function checkHour(hourPa: number): void {
  if (!Number.isInteger(hourPa) || hourPa < 0 || hourPa > 23) throw new RangeError(`hour must be 0..23, got ${hourPa}`);
}

/** Next HH:00 Panamá strictly after `now`. */
export function nextBackupAt(now: Date, hourPa: number): Date {
  checkHour(hourPa);
  const p = panamaParts(now);
  let t = fromPanama(p.y, p.m, p.d, hourPa).getTime();
  if (t <= now.getTime()) t += DAY_MS;
  return new Date(t);
}

/** Day `day` (1..28) at HH:00 Panamá of the current or next Panamá month, strictly after `now`. */
export function nextDrillAt(now: Date, day: number, hourPa: number): Date {
  checkHour(hourPa);
  if (!Number.isInteger(day) || day < 1 || day > 28) throw new RangeError(`day must be 1..28, got ${day}`);
  const p = panamaParts(now);
  const thisMonth = fromPanama(p.y, p.m, day, hourPa);
  return thisMonth.getTime() > now.getTime() ? thisMonth : fromPanama(p.y, p.m + 1, day, hourPa);
}

/** A catch-up backup is due when there is no complete set or the last one is older than 26 h. */
export function shouldCatchUp(lastCompleteAt: Date | null, now: Date): boolean {
  return lastCompleteAt === null || now.getTime() - lastCompleteAt.getTime() > 26 * HOUR_MS;
}
