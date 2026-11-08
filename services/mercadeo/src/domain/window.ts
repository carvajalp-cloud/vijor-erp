import { isHolidayPa } from "./holidays.js";
import { DAY_MS, atPa, paParts } from "./time.js";

/**
 * Send window (CONTRACT D21, §8.2.3), Panamá time: Mon–Fri [08:00, 18:00), Sat [08:00, 12:00), never on Sunday
 * nor on a Panamá national holiday (`holidays.ts`).
 */
export const OPEN_MINUTE = 8 * 60;

/** Closing minute of the Panamá day, or null when the day has no window. */
function closeMinute(weekday: number, isoDate: string): number | null {
  if (weekday === 0 || isHolidayPa(isoDate)) return null;
  return weekday === 6 ? 12 * 60 : 18 * 60;
}

export function inWindow(at: Date): boolean {
  const p = paParts(at);
  const close = closeMinute(p.weekday, p.isoDate);
  return close !== null && p.minuteOfDay >= OPEN_MINUTE && p.minuteOfDay < close;
}

/** `at` itself when inside the window, else the next window start (08:00 Panamá of the next open day). */
export function nextSendAt(at: Date): Date {
  if (inWindow(at)) return at;
  const p = paParts(at);
  if (closeMinute(p.weekday, p.isoDate) !== null && p.minuteOfDay < OPEN_MINUTE) return atPa(at, 8, 0);
  // 400 days covers any run of holidays; the loop always ends on the first Monday that is not a holiday.
  for (let i = 1; i <= 400; i++) {
    const day = new Date(at.getTime() + i * DAY_MS);
    const q = paParts(day);
    if (closeMinute(q.weekday, q.isoDate) !== null) return atPa(day, 8, 0);
  }
  /* v8 ignore next */
  throw new Error("no send window within 400 days");
}
