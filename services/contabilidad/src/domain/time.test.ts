import { describe, expect, it } from "vitest";

import {
  firstDayOf,
  isPeriod,
  minPeriod,
  nextPeriod,
  PA_OFFSET_MIN,
  paDate,
  parseDate,
  parsePeriod,
  periodEnd,
  periodLabel,
  periodOf,
  periodOfDate,
  periodsBetween,
  periodStart,
} from "./time.js";

describe("time (Panamá, UTC−5)", () => {
  it("offset is −300 minutes", () => {
    expect(PA_OFFSET_MIN).toBe(-300);
  });
  it("P1/P2 periodOf at the month boundary", () => {
    expect(periodOf(new Date("2026-12-01T04:59:59Z"))).toBe("2026-11");
    expect(periodOf(new Date("2026-12-01T05:00:00Z"))).toBe("2026-12");
  });
  it("paDate uses the Panamá calendar date", () => {
    expect(paDate(new Date("2027-01-01T04:59:59Z"))).toBe("2026-12-31");
    expect(paDate(new Date("2027-01-01T05:00:00Z"))).toBe("2027-01-01");
  });
  it("periodStart / periodEnd are 00:00 Panamá (05:00Z)", () => {
    expect(periodStart("2026-11").toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(periodEnd("2026-11").toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(periodEnd("2026-12").toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });
  it("nextPeriod rolls the year", () => {
    expect(nextPeriod("2026-11")).toBe("2026-12");
    expect(nextPeriod("2026-12")).toBe("2027-01");
  });
  it("periodLabel in Spanish", () => {
    expect(periodLabel("2026-11")).toBe("noviembre de 2026");
    expect(periodLabel("2027-01")).toBe("enero de 2027");
  });
  it("parsePeriod / isPeriod validate", () => {
    expect(parsePeriod("2026-02")).toEqual({ year: 2026, month: 2 });
    expect(() => parsePeriod("2026-13")).toThrow(RangeError);
    expect(() => parsePeriod("2026-00")).toThrow(RangeError);
    expect(() => parsePeriod("2026-1")).toThrow(RangeError);
    expect(isPeriod("2026-11")).toBe(true);
    expect(isPeriod("noviembre")).toBe(false);
  });
  it("parseDate validates the calendar", () => {
    expect(parseDate("2028-02-29")).toEqual({ year: 2028, month: 2, day: 29 });
    expect(() => parseDate("2026-02-29")).toThrow(RangeError);
    expect(() => parseDate("2026-13-01")).toThrow(RangeError);
    expect(() => parseDate("2026-11-1")).toThrow(RangeError);
  });
  it("periodOfDate and firstDayOf", () => {
    expect(periodOfDate("2026-11-20")).toBe("2026-11");
    expect(() => periodOfDate("2026-11-31")).toThrow(RangeError);
    expect(firstDayOf("2027-01")).toBe("2027-01-01");
    expect(() => firstDayOf("2027-1")).toThrow(RangeError);
  });
  it("periodsBetween is inclusive, empty when reversed, bounded", () => {
    expect(periodsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(periodsBetween("2026-11", "2026-11")).toEqual(["2026-11"]);
    expect(periodsBetween("2026-12", "2026-11")).toEqual([]);
    expect(() => periodsBetween("1900-01", "2200-01")).toThrow(RangeError);
    expect(() => periodsBetween("x", "2026-11")).toThrow(RangeError);
  });
  it("minPeriod", () => {
    expect(minPeriod("2026-10", "2026-11")).toBe("2026-10");
    expect(minPeriod("2026-12", "2026-11")).toBe("2026-11");
  });
});
