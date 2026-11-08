import { describe, expect, it } from "vitest";

import {
  dayWithin,
  daysIn,
  fromPanama,
  nextPeriod,
  panamaDay,
  panamaParts,
  parsePeriod,
  periodBounds,
  periodOf,
  previousPeriod,
  within,
} from "./time.js";

const at = (s: string) => new Date(s);

describe("time (Panamá UTC−5)", () => {
  it("panamaParts shifts by five hours", () => {
    expect(panamaParts(at("2026-12-01T04:59:59Z"))).toEqual({ year: 2026, month: 11, day: 30, hour: 23, minute: 59, second: 59 });
    expect(panamaParts(at("2026-12-01T13:00:00Z"))).toEqual({ year: 2026, month: 12, day: 1, hour: 8, minute: 0, second: 0 });
  });
  it("fromPanama is the inverse", () => {
    expect(fromPanama(2026, 12, 1, 8).toISOString()).toBe("2026-12-01T13:00:00.000Z");
    expect(fromPanama(2026, 12, 1).toISOString()).toBe("2026-12-01T05:00:00.000Z");
  });
  it("periodOf uses the Panamá date", () => {
    expect(periodOf(at("2026-12-01T04:59:59Z"))).toBe("2026-11");
    expect(periodOf(at("2026-12-01T05:00:00Z"))).toBe("2026-12");
  });
  it("previous and next period roll the year", () => {
    expect(previousPeriod("2027-01")).toBe("2026-12");
    expect(previousPeriod("2026-11")).toBe("2026-10");
    expect(nextPeriod("2026-12")).toBe("2027-01");
    expect(nextPeriod("2026-11")).toBe("2026-12");
  });
  it("periodBounds are Panamá midnights", () => {
    const b = periodBounds("2026-12");
    expect(b.start.toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(b.end.toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });
  it("panamaDay and daysIn", () => {
    expect(panamaDay(at("2026-12-01T04:59:59Z"))).toBe("2026-11-30");
    expect(daysIn("2028-02")).toBe(29);
    expect(daysIn("2026-11")).toBe(30);
  });
  it("parsePeriod refuses anything but YYYY-MM", () => {
    expect(parsePeriod("2026-11")).toEqual({ year: 2026, month: 11 });
    expect(() => parsePeriod("2026-13")).toThrow(RangeError);
    expect(() => parsePeriod("2026-1")).toThrow(RangeError);
  });
  it("within is [start, end) and false for null", () => {
    const b = periodBounds("2026-11");
    expect(within(b.start, b)).toBe(true);
    expect(within(new Date(b.end.getTime() - 1), b)).toBe(true);
    expect(within(b.end, b)).toBe(false);
    expect(within(null, b)).toBe(false);
    expect(within(undefined, b)).toBe(false);
  });
  it("dayWithin compares Panamá days", () => {
    const b = periodBounds("2026-11");
    expect(dayWithin("2026-11-01", b)).toBe(true);
    expect(dayWithin("2026-11-30", b)).toBe(true);
    expect(dayWithin("2026-10-31", b)).toBe(false);
    expect(dayWithin("2026-12-01", b)).toBe(false);
  });
});
