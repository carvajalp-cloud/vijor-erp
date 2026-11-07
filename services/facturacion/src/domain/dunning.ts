import { d } from "./money.js";
import { addDaysPa, atPa, DAY_MS, dayStartPa, dueDateOf, HOUR_MS } from "./time.js";

/**
 * Retries, dunning, suspension and reactivation (CONTRACT P15, P16, §5.9, §17 H3/H7/H8/M7/M10).
 * Every customer-facing instant is 09:00 Panamá.
 */

export const CHARGE_RETRY_DAYS: readonly number[] = [1, 3, 7];
const NOTICE_HOUR = 9;

/** 09:00 Panamá on the first attempt's day + RETRY[n−1]; null after attempt 4 (or for an invalid attempt). */
export function nextChargeAt(firstAttemptAt: Date, failedAttempt: number): Date | null {
  const days = CHARGE_RETRY_DAYS[failedAttempt - 1];
  if (days === undefined) return null;
  return atPa(addDaysPa(dayStartPa(firstAttemptAt), days), NOTICE_HOUR, 0);
}

/** 00:00 Panamá of (issue date + dueDays + 1): the exclusive deadline; the date shown is dueDateOf(dueAt). */
export function dueAtFor(issuedAt: Date, dueDays: number): Date {
  return addDaysPa(dayStartPa(issuedAt), dueDays + 1);
}

export type DunningStep = "recordatorio_3" | "recordatorio_7" | "aviso_15";

const STEPS: readonly { step: DunningStep; day: number }[] = [
  { step: "recordatorio_3", day: 3 },
  { step: "recordatorio_7", day: 7 },
  { step: "aviso_15", day: 15 },
];

/** 09:00 Panamá on due date + 3, 7, 15 and suspendDay (due date = dueDateOf(dueAt), §17 H8). */
export function dunningSchedule(dueAt: Date, suspendDay: number): { step: DunningStep | "suspension"; at: Date }[] {
  const due = dueDateOf(dueAt);
  const at = (day: number) => atPa(addDaysPa(due, day), NOTICE_HOUR, 0);
  return [...STEPS.map((s) => ({ step: s.step, at: at(s.day) })), { step: "suspension" as const, at: at(suspendDay) }];
}

/** Panamá date(now) − due date, ≥ 0. */
export function overdueDays(dueAt: Date, now: Date): number {
  const days = Math.round((dayStartPa(now).getTime() - dueDateOf(dueAt).getTime()) / DAY_MS);
  return Math.max(0, days);
}

/**
 * Suspension is due when the balance is still > 0, the account is not suspended, the invoice is not paused, a service
 * is in force (§17 H7), the suspension instant has come, and the day-15 notice was sent on both channels at least
 * `minNoticeHours` earlier (§17 M7).
 */
export function suspensionDue(x: {
  balance: string;
  dueAt: Date;
  now: Date;
  suspendDay: number;
  noticeSentAt: Date | null;
  minNoticeHours: number;
  accountSuspended: boolean;
  paused: boolean;
  serviceInForce: boolean;
}): boolean {
  if (!d(x.balance).gt(0) || x.accountSuspended || x.paused || !x.serviceInForce || x.noticeSentAt === null) return false;
  const suspendAt = atPa(addDaysPa(dueDateOf(x.dueAt), x.suspendDay), NOTICE_HOUR, 0);
  if (x.now.getTime() < suspendAt.getTime()) return false;
  return x.now.getTime() - x.noticeSentAt.getTime() >= x.minNoticeHours * HOUR_MS;
}

/** §17 H7: the day-15 step is the suspension notice only when a service is in force. */
export function day15Kind(serviceInForce: boolean): "aviso_suspension" | "recordatorio_sin_servicio" {
  return serviceInForce ? "aviso_suspension" : "recordatorio_sin_servicio";
}

/** §17 M7: both channels present (each via mensaje.enviado or staff evidence). */
export function noticeComplete(channels: { whatsapp?: unknown; email?: unknown }): boolean {
  return channels.whatsapp !== undefined && channels.whatsapp !== null && channels.email !== undefined && channels.email !== null;
}

/** §17 M10: no open, unpaused invoice is overdue ≥ thresholdDays (default 15); a paused (disputed) one never blocks. */
export function canReactivate(open: readonly { balance: string; dueAt: Date; paused: boolean }[], now: Date, thresholdDays = 15): boolean {
  return !open.some((i) => !i.paused && d(i.balance).gt(0) && overdueDays(i.dueAt, now) >= thresholdDays);
}

/** §17 H3: a pending gateway payment past its timeout is asked once more, then rejected `sin_respuesta`. */
export function pendingExpired(requestedAt: Date, now: Date, timeoutHours: number): boolean {
  return now.getTime() - requestedAt.getTime() >= timeoutHours * HOUR_MS;
}
