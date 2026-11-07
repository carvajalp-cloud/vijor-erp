import { describe, expect, it } from "vitest";

import { DEFAULT_CALENDAR } from "./agenda.js";
import { PANAMA_HOLIDAYS } from "./holidays-pa.js";
import { firstResponseMinutes, firstResponseStats, hoursStats, isEndpoint, median, percentile, ratio, round, slaPct, visitHours } from "./kpi.js";
import type { SlaCalendar } from "./sla.js";
import { fromPanama } from "./time.js";

const cal: SlaCalendar = { cfg: DEFAULT_CALENDAR, holidays: new Set(PANAMA_HOLIDAYS.map((h) => h.day)) };

describe("kpi helpers (§5.5)", () => {
  it("K1 median", () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([3, 1])).toBe(2);
    expect(median([3, 1, 2])).toBe(2);
  });

  it("K2 percentile (nearest rank)", () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
    expect(percentile([5], 90)).toBe(5);
    expect(percentile([], 90)).toBeNull();
    expect(percentile([4, 2], 0)).toBe(2);
  });

  it("K3 ratio half-up", () => {
    expect(ratio(3, 0)).toBeNull();
    expect(ratio(10, 3)).toBe(3.33);
    expect(ratio(2, 3)).toBe(0.67);
    expect(ratio(1, 8, 1)).toBe(0.1);
    expect(round(2.675, 2)).toBe(2.68);
    expect(round(-1.005, 2)).toBe(-1.01);
  });

  it("K4 first response in business minutes, minus the paused minutes", () => {
    const t = { clockStartsAt: fromPanama(2026, 11, 12, 17, 30), openedAt: fromPanama(2026, 11, 12, 17, 0), firstResponseAt: fromPanama(2026, 11, 13, 8, 30) };
    expect(firstResponseMinutes({ ...t, pausedMinutes: 0 }, cal)).toBe(60);
    expect(firstResponseMinutes({ ...t, pausedMinutes: 20 }, cal)).toBe(40);
    expect(firstResponseMinutes({ ...t, pausedMinutes: 500 }, cal)).toBe(0);
  });

  it("K4b Friday 17:30 → Monday 08:30 counts Saturday 08:00–12:00 (300)", () => {
    const t = { clockStartsAt: fromPanama(2026, 11, 13, 17, 30), openedAt: fromPanama(2026, 11, 13, 17, 30), firstResponseAt: fromPanama(2026, 11, 16, 8, 30), pausedMinutes: 0 };
    expect(firstResponseMinutes(t, cal)).toBe(300);
    expect(firstResponseMinutes({ ...t, clockStartsAt: null }, cal)).toBe(300);
  });

  it("K5 no first response → null", () => {
    expect(firstResponseMinutes({ clockStartsAt: null, openedAt: fromPanama(2026, 11, 12, 9, 0), firstResponseAt: null, pausedMinutes: 0 }, cal)).toBeNull();
  });

  it("K6 visit hours", () => {
    const nine = fromPanama(2026, 11, 12, 9, 0);
    const half = fromPanama(2026, 11, 12, 10, 30);
    expect(visitHours(nine, half)).toBe(1.5);
    expect(visitHours(half, nine)).toBeNull();
    expect(visitHours(null, half)).toBeNull();
    expect(visitHours(nine, null)).toBeNull();
  });

  it("K7 endpoints", () => {
    expect(isEndpoint("laptop")).toBe(true);
    expect(isEndpoint("router")).toBe(false);
  });

  it("report blocks", () => {
    expect(firstResponseStats([30, 90])).toEqual({ count: 2, avgBusinessMin: 60, medianBusinessMin: 60, p90BusinessMin: 90 });
    expect(firstResponseStats([])).toEqual({ count: 0, avgBusinessMin: null, medianBusinessMin: null, p90BusinessMin: null });
    expect(hoursStats([1.5, 2, 0.25])).toEqual({ visits: 3, totalHours: 3.75, avgHours: 1.25, medianHours: 1.5 });
    expect(hoursStats([])).toEqual({ visits: 0, totalHours: 0, avgHours: null, medianHours: null });
    expect(slaPct({ eligible: 3, met: 2 }, { eligible: 1, met: 0 })).toBe(50);
    expect(slaPct({ eligible: 0, met: 0 }, { eligible: 0, met: 0 })).toBeNull();
  });
});
