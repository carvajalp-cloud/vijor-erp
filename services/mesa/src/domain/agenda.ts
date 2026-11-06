import { z } from "zod";

import { addDays, fromPanama, panamaDay, parseHHMM, toPanama } from "./time.js";

/**
 * Pre-sale visit slots (brief §7, "visita sin costo de 2 horas"). Pure rules:
 * the service feeds the calendar, the holidays and the occupied starts; this
 * file decides which slots exist and which are free. Tested at the minute.
 */

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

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

export function isBusinessDay(at: Date, cfg: CalendarConfig, holidays: ReadonlySet<string>): boolean {
  const p = toPanama(at);
  const day = cfg.days[WEEKDAYS[p.weekday] as Weekday];
  if (!day) return false;
  return !holidays.has(panamaDay(at));
}

/** Every slot start that the calendar allows from `now` (+ notice) up to the horizon, in order. */
export function candidateSlots(cfg: CalendarConfig, holidays: ReadonlySet<string>, now: Date): Date[] {
  const earliest = new Date(now.getTime() + cfg.minNoticeHours * 60 * 60 * 1000);
  const horizonEnd = addDays(now, cfg.horizonDays);
  const out: Date[] = [];
  const start = toPanama(now);
  for (let i = 0; i <= cfg.horizonDays; i++) {
    const dayStart = addDays(fromPanama(start.year, start.month, start.day), i);
    const p = toPanama(dayStart);
    const day = cfg.days[WEEKDAYS[p.weekday] as Weekday];
    if (!day?.visits || holidays.has(panamaDay(dayStart))) continue;
    const close = parseHHMM(day.close);
    for (const s of cfg.visitStarts) {
      const { hour, minute } = parseHHMM(s);
      const startAt = fromPanama(p.year, p.month, p.day, hour, minute);
      const endMinutes = hour * 60 + minute + cfg.visitDurationMin;
      if (endMinutes > close.hour * 60 + close.minute) continue; // the visit must end within opening hours
      if (startAt < earliest || startAt > horizonEnd) continue;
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
export function isCandidate(cfg: CalendarConfig, holidays: ReadonlySet<string>, now: Date, startAt: Date): boolean {
  return candidateSlots(cfg, holidays, now).some((c) => c.getTime() === startAt.getTime());
}

export function nextFree(cfg: CalendarConfig, holidays: ReadonlySet<string>, now: Date, occupiedStarts: readonly Date[]): Date | undefined {
  return freeSlots(candidateSlots(cfg, holidays, now), occupiedStarts)[0];
}
