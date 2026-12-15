import { describe, expect, it } from "vitest";

import {
  DEFAULT_CALENDAR,
  HOLIDAYS_SEEDED_UNTIL_KEY,
  HOLIDAY_WARNING_DAYS,
  SLOT_KINDS,
  candidateSlots,
  freeSlots,
  holidayStatus,
  holidaysToSeed,
  isBusinessDay,
  isCandidate,
  nextFree,
} from "./agenda.js";
import { PANAMA_HOLIDAYS } from "./holidays-pa.js";
import { addDays, fromPanama, panamaDay, parseHHMM, toPanama } from "./time.js";

const holidays = new Set(PANAMA_HOLIDAYS.map((h) => h.day));
// Thursday 2026-11-12 10:30 Panamá
const now = fromPanama(2026, 11, 12, 10, 30);

describe("Panamá time", () => {
  it("is a fixed UTC-5 offset", () => {
    expect(fromPanama(2026, 11, 12, 8, 0).toISOString()).toBe("2026-11-12T13:00:00.000Z");
    expect(toPanama(new Date("2026-11-13T02:30:00.000Z"))).toMatchObject({ year: 2026, month: 11, day: 12, hour: 21, minute: 30, weekday: 4 });
    expect(panamaDay(new Date("2026-11-13T02:30:00.000Z"))).toBe("2026-11-12");
  });
});

describe("candidateSlots", () => {
  const slots = candidateSlots(DEFAULT_CALENDAR, holidays, now);
  const local = slots.map((s) => {
    const p = toPanama(s);
    return `${panamaDay(s)} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
  });

  it("starts with 20 h notice: nothing today, the first slot is Friday 08:00", () => {
    expect(local[0]).toBe("2026-11-13 08:00");
    expect(local.slice(0, 4)).toEqual(["2026-11-13 08:00", "2026-11-13 10:00", "2026-11-13 13:00", "2026-11-13 15:00"]);
  });

  it("skips weekends and Panamá holidays (28 Nov is a Saturday; 8 Dec is Día de la Madre)", () => {
    expect(local.some((s) => s.startsWith("2026-11-14") || s.startsWith("2026-11-15"))).toBe(false);
    expect(local.some((s) => s.startsWith("2026-12-08"))).toBe(false);
    expect(local.some((s) => s.startsWith("2026-12-07"))).toBe(true);
  });

  it("stays inside the 30-day horizon", () => {
    const last = slots[slots.length - 1]!;
    expect(last.getTime()).toBeLessThanOrEqual(now.getTime() + 30 * 24 * 3600 * 1000);
    expect(slots.length).toBeGreaterThan(60);
  });

  it("never offers a slot that would end after closing time", () => {
    const cfg = { ...DEFAULT_CALENDAR, visitStarts: ["08:00", "17:00"] };
    const s = candidateSlots(cfg, holidays, now).map((d) => toPanama(d).hour);
    expect(s).not.toContain(17);
    expect(s).toContain(8);
  });
});

describe("free slots and booking checks", () => {
  it("removes occupied starts and finds the next free one", () => {
    const candidates = candidateSlots(DEFAULT_CALENDAR, holidays, now);
    const occupied = [candidates[0]!, candidates[1]!];
    const free = freeSlots(candidates, occupied);
    expect(free).toHaveLength(candidates.length - 2);
    expect(nextFree(DEFAULT_CALENDAR, holidays, now, occupied)?.getTime()).toBe(candidates[2]!.getTime());
  });

  it("accepts only exact calendar slots", () => {
    expect(isCandidate(DEFAULT_CALENDAR, holidays, now, fromPanama(2026, 11, 13, 10, 0))).toBe(true);
    expect(isCandidate(DEFAULT_CALENDAR, holidays, now, fromPanama(2026, 11, 13, 10, 30))).toBe(false);
    expect(isCandidate(DEFAULT_CALENDAR, holidays, now, fromPanama(2026, 11, 12, 15, 0))).toBe(false); // too soon
    expect(isCandidate(DEFAULT_CALENDAR, holidays, now, fromPanama(2026, 11, 14, 8, 0))).toBe(false); // Saturday
  });

  it("knows business days (Saturday is a business day for remote support, a holiday is not)", () => {
    expect(isBusinessDay(fromPanama(2026, 11, 14, 9, 0), DEFAULT_CALENDAR, holidays)).toBe(true);
    expect(isBusinessDay(fromPanama(2026, 11, 15, 9, 0), DEFAULT_CALENDAR, holidays)).toBe(false);
    expect(isBusinessDay(fromPanama(2026, 11, 10, 9, 0), DEFAULT_CALENDAR, holidays)).toBe(false);
  });
});

describe("per-kind notice and earliest start (Phase 3, §6.2)", () => {
  const fmt = (d: Date | undefined): string => {
    if (!d) return "none";
    const p = toPanama(d);
    return `${panamaDay(d)} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
  };

  it("C1 Thu 12-Nov 16:00 + earliest Fri 08:00 → Fri 08:00 (the 20 h notice alone gives 13:00)", () => {
    const at = fromPanama(2026, 11, 12, 16, 0);
    expect(fmt(candidateSlots(DEFAULT_CALENDAR, holidays, at)[0])).toBe("2026-11-13 13:00");
    expect(fmt(candidateSlots(DEFAULT_CALENDAR, holidays, at, { noticeHours: 0, earliest: fromPanama(2026, 11, 13, 8, 0) })[0])).toBe("2026-11-13 08:00");
  });

  it("C2 Fri 13-Nov 10:00, earliest Mon 16 08:00 → Mon 16 08:00", () => {
    const at = fromPanama(2026, 11, 13, 10, 0);
    expect(fmt(candidateSlots(DEFAULT_CALENDAR, holidays, at, { noticeHours: 0, earliest: fromPanama(2026, 11, 16, 8, 0) })[0])).toBe("2026-11-16 08:00");
  });

  it("C3 Mon 9-Nov 10:00, earliest Wed 11 08:00 → Wed 11 08:00 (Tue 10 is a holiday)", () => {
    const at = fromPanama(2026, 11, 9, 10, 0);
    expect(fmt(candidateSlots(DEFAULT_CALENDAR, holidays, at, { noticeHours: 0, earliest: fromPanama(2026, 11, 11, 8, 0) })[0])).toBe("2026-11-11 08:00");
  });

  it("C4 `until` reaches beyond the 30-day horizon and is exclusive", () => {
    const at = fromPanama(2026, 11, 2, 10, 0);
    const until = new Date("2027-01-01T05:00:00.000Z");
    const slots = candidateSlots(DEFAULT_CALENDAR, holidays, at, { noticeHours: 0, earliest: fromPanama(2026, 12, 1, 8, 0), until });
    expect(fmt(slots[0])).toBe("2026-12-01 08:00");
    expect(fmt(slots[slots.length - 1])).toBe("2026-12-31 15:00");
    expect(slots.every((s) => s < until)).toBe(true);
    const tight = candidateSlots(DEFAULT_CALENDAR, holidays, at, { noticeHours: 0, until: fromPanama(2026, 11, 2, 13, 0) });
    expect(tight.map((s) => fmt(s))).toEqual(["2026-11-02 10:00"]); // a start equal to now counts; `until` itself does not
    expect(candidateSlots(DEFAULT_CALENDAR, holidays, at, { until: fromPanama(2026, 11, 1, 8, 0) })).toEqual([]);
  });

  it("no notice and no earliest offers the rest of today", () => {
    const at = fromPanama(2026, 11, 12, 10, 30);
    expect(fmt(candidateSlots(DEFAULT_CALENDAR, holidays, at, { noticeHours: 0 })[0])).toBe("2026-11-12 13:00");
    expect(fmt(candidateSlots(DEFAULT_CALENDAR, holidays, at, { earliest: fromPanama(2026, 11, 12, 11, 0) })[0])).toBe("2026-11-13 08:00");
  });

  it("isCandidate and nextFree take the same options", () => {
    const at = fromPanama(2026, 11, 12, 16, 0);
    const opts = { noticeHours: 0, earliest: fromPanama(2026, 11, 13, 8, 0) };
    const friday8 = fromPanama(2026, 11, 13, 8, 0);
    expect(isCandidate(DEFAULT_CALENDAR, holidays, at, friday8)).toBe(false);
    expect(isCandidate(DEFAULT_CALENDAR, holidays, at, friday8, opts)).toBe(true);
    expect(fmt(nextFree(DEFAULT_CALENDAR, holidays, at, [friday8], opts))).toBe("2026-11-13 10:00");
  });
});

describe("holiday horizon (decision 26)", () => {
  it("warns when fewer than 183 days of holidays remain", () => {
    const last = PANAMA_HOLIDAYS[PANAMA_HOLIDAYS.length - 1]!.day;
    expect(last).toBe("2027-12-25");
    expect(HOLIDAY_WARNING_DAYS).toBe(183);
    expect(holidayStatus(last, fromPanama(2026, 11, 7, 10, 0))).toEqual({ holidaysUntil: "2027-12-25", holidayWarning: false });
    expect(holidayStatus(last, fromPanama(2027, 7, 1, 10, 0))).toEqual({ holidaysUntil: "2027-12-25", holidayWarning: true });
    expect(holidayStatus(last, addDays(fromPanama(2027, 12, 25, 0, 0), -HOLIDAY_WARNING_DAYS)).holidayWarning).toBe(false);
    expect(holidayStatus(null, fromPanama(2026, 11, 7, 10, 0))).toEqual({ holidaysUntil: null, holidayWarning: true });
  });
});

describe("holidaysToSeed (decision 26: a deleted holiday stays deleted)", () => {
  const list = [
    { day: "2026-12-25", name: "Navidad" },
    { day: "2026-01-01", name: "Año Nuevo" },
    { day: "2027-12-25", name: "Navidad" },
  ];

  it("the first boot seeds the whole list and marks its last day", () => {
    expect(holidaysToSeed(list, null)).toEqual({ rows: list, seededUntil: "2027-12-25" });
    const real = holidaysToSeed(PANAMA_HOLIDAYS, null);
    expect(real.rows).toHaveLength(PANAMA_HOLIDAYS.length);
    expect(real.seededUntil).toBe("2027-12-25");
    expect(HOLIDAYS_SEEDED_UNTIL_KEY).toBe("holidays_seeded_until");
  });

  it("later boots seed only the days after the mark, never an entry already seeded, and the mark never moves back", () => {
    expect(holidaysToSeed(list, "2027-12-25")).toEqual({ rows: [], seededUntil: "2027-12-25" });
    const nextRelease = [...list, { day: "2028-01-01", name: "Año Nuevo" }];
    expect(holidaysToSeed(nextRelease, "2027-12-25")).toEqual({ rows: [{ day: "2028-01-01", name: "Año Nuevo" }], seededUntil: "2028-01-01" });
    expect(holidaysToSeed(list, "2030-01-01")).toEqual({ rows: [], seededUntil: "2030-01-01" });
    expect(holidaysToSeed([], null)).toEqual({ rows: [], seededUntil: null });
  });
});

describe("vocabularies and parsing", () => {
  it("slot kinds include the admin block", () => {
    expect(SLOT_KINDS).toEqual(["preventa", "soporte", "preventiva", "instalacion", "bloqueo"]);
  });

  it("rejects malformed HH:MM", () => {
    expect(parseHHMM("08:30")).toEqual({ hour: 8, minute: 30 });
    expect(() => parseHHMM("8:30")).toThrow(/invalid time/);
  });
});
