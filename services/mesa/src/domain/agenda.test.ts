import { describe, expect, it } from "vitest";

import { DEFAULT_CALENDAR, candidateSlots, freeSlots, isBusinessDay, isCandidate, nextFree } from "./agenda.js";
import { PANAMA_HOLIDAYS } from "./holidays-pa.js";
import { fromPanama, panamaDay, toPanama } from "./time.js";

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
