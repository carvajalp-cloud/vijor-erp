import { z } from "zod";

import { addDays, fromPanama, panamaDay, parseHHMM, toPanama } from "./time.js";

/**
 * Visit slots of the technician (brief §7, "visita sin costo de 2 horas"). Pure rules:
 * the service feeds the calendar, the holidays and the occupied starts; this
 * file decides which slots exist and which are free. Tested at the minute.
 * Phase 3: support and preventive visits use the same slots with their own notice and
 * earliest start (`CandidateOpts`); the defaults keep the pre-sale behaviour.
 */

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** tech_slots.kind / tech_slots.status (inline enums in schema.ts, C11). */
export const SLOT_KINDS = ["preventa", "soporte", "preventiva", "instalacion", "bloqueo"] as const;
export const SLOT_STATUSES = ["reservado", "hecho", "bloqueado"] as const;
/** Warn (boot log, GET /calendar, /status) when fewer days of holidays than this remain (decision 26). */
export const HOLIDAY_WARNING_DAYS = 183;

export const calendarConfigSchema = z.object({
  days: z.record(
    z.enum(WEEKDAYS),
    z.object({
      open: z.string().regex(/^\d{2}:\d{2}$/),
      close: z.string().regex(/^\d{2}:\d{2}$/),
      /** On-site visits are offered this day (Saturdays are remote-only: false). */
      visits: z.boolean(),
    }),
  ),
  visitStarts: z.array(z.string().regex(/^\d{2}:\d{2}$/)).min(1),
  visitDurationMin: z.number().int().positive(),
  minNoticeHours: z.number().int().nonnegative(),
  horizonDays: z.number().int().positive(),
});
export type CalendarConfig = z.infer<typeof calendarConfigSchema>;

/** The calendar of the brief: Mon–Fri 08–18 with visits, Sat 08–12 remote only. */
export const DEFAULT_CALENDAR: CalendarConfig = {
  days: {
    mon: { open: "08:00", close: "18:00", visits: true },
    tue: { open: "08:00", close: "18:00", visits: true },
    wed: { open: "08:00", close: "18:00", visits: true },
    thu: { open: "08:00", close: "18:00", visits: true },
    fri: { open: "08:00", close: "18:00", visits: true },
    sat: { open: "08:00", close: "12:00", visits: false },
  },
  visitStarts: ["08:00", "10:00", "13:00", "15:00"],
  visitDurationMin: 120,
  minNoticeHours: 20,
  horizonDays: 30,
};

/** How a caller narrows the candidate slots (§6.2). Omitted fields keep the pre-sale defaults. */
export interface CandidateOpts {
  /** Overrides `cfg.minNoticeHours` (support and preventive visits pass 0 and an `earliest`). */
  noticeHours?: number | undefined;
  /** No slot starts before this instant. */
  earliest?: Date | undefined;
  /** Exclusive end instead of the horizon; may go beyond `cfg.horizonDays` (preventive booking, N38). */
  until?: Date | undefined;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function isBusinessDay(at: Date, cfg: CalendarConfig, holidays: ReadonlySet<string>): boolean {
  const p = toPanama(at);
  const day = cfg.days[WEEKDAYS[p.weekday] as Weekday];
  if (!day) return false;
  return !holidays.has(panamaDay(at));
}

/**
 * Every slot start that the calendar allows, in order: from max(now + notice, earliest) up to
 * the horizon (inclusive) or `until` (exclusive). The day loop runs until it passes that end.
 */
export function candidateSlots(cfg: CalendarConfig, holidays: ReadonlySet<string>, now: Date, opts: CandidateOpts = {}): Date[] {
  const notice = new Date(now.getTime() + (opts.noticeHours ?? cfg.minNoticeHours) * HOUR_MS);
  const earliest = opts.earliest !== undefined && opts.earliest > notice ? opts.earliest : notice;
  const horizonEnd = opts.until ?? addDays(now, cfg.horizonDays);
  const start = toPanama(now);
  const firstDay = fromPanama(start.year, start.month, start.day);
  const lastIndex = Math.floor((horizonEnd.getTime() - firstDay.getTime()) / DAY_MS);
  const out: Date[] = [];
  for (let i = 0; i <= lastIndex; i++) {
    const dayStart = addDays(firstDay, i);
    const p = toPanama(dayStart);
    const day = cfg.days[WEEKDAYS[p.weekday] as Weekday];
    if (!day?.visits || holidays.has(panamaDay(dayStart))) continue;
    const close = parseHHMM(day.close);
    for (const s of cfg.visitStarts) {
      const { hour, minute } = parseHHMM(s);
      const startAt = fromPanama(p.year, p.month, p.day, hour, minute);
      const endMinutes = hour * 60 + minute + cfg.visitDurationMin;
      if (endMinutes > close.hour * 60 + close.minute) continue; // the visit must end within opening hours
      if (startAt < earliest) continue;
      if (opts.until ? startAt >= opts.until : startAt > horizonEnd) continue;
      out.push(startAt);
    }
  }
  return out;
}

export function freeSlots(candidates: readonly Date[], occupiedStarts: readonly Date[]): Date[] {
  const taken = new Set(occupiedStarts.map((d) => d.getTime()));
  return candidates.filter((c) => !taken.has(c.getTime()));
}

/** Is `startAt` exactly one of the slots the calendar offers right now? */
export function isCandidate(cfg: CalendarConfig, holidays: ReadonlySet<string>, now: Date, startAt: Date, opts: CandidateOpts = {}): boolean {
  return candidateSlots(cfg, holidays, now, opts).some((c) => c.getTime() === startAt.getTime());
}

export function nextFree(
  cfg: CalendarConfig,
  holidays: ReadonlySet<string>,
  now: Date,
  occupiedStarts: readonly Date[],
  opts: CandidateOpts = {},
): Date | undefined {
  return freeSlots(candidateSlots(cfg, holidays, now, opts), occupiedStarts)[0];
}

/** `mesa_settings` key: the last day of the static holiday list (holidays-pa.ts) already seeded (decision 26). */
export const HOLIDAYS_SEEDED_UNTIL_KEY = "holidays_seeded_until";

/**
 * The static holidays still to seed and the new seed mark. Each entry is inserted once (only days
 * after the stored mark), so a holiday the admin deleted with `DELETE /holidays/:day` stays deleted
 * after a reboot, while entries a later release appends to holidays-pa.ts are still seeded. A mark
 * of null (first boot) seeds the whole list; the mark never moves back.
 */
export function holidaysToSeed<T extends { day: string }>(list: readonly T[], seededUntil: string | null): { rows: T[]; seededUntil: string | null } {
  const rows = list.filter((h) => seededUntil === null || h.day > seededUntil);
  const mark = rows.reduce<string | null>((max, h) => (max === null || h.day > max ? h.day : max), seededUntil);
  return { rows, seededUntil: mark };
}

/** Last seeded holiday and whether fewer than HOLIDAY_WARNING_DAYS of holidays remain (none at all → warning). */
export function holidayStatus(lastHoliday: string | null, now: Date): { holidaysUntil: string | null; holidayWarning: boolean } {
  return {
    holidaysUntil: lastHoliday,
    holidayWarning: lastHoliday === null || lastHoliday < panamaDay(addDays(now, HOLIDAY_WARNING_DAYS)),
  };
}
