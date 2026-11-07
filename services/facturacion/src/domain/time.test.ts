import { describe, expect, it } from "vitest";

import {
  addDaysPa,
  addMonths,
  atPa,
  dateLabel,
  dayStartPa,
  daysInPeriod,
  dueDateOf,
  isoDatePa,
  nextPeriod,
  parsePeriod,
  periodEnd,
  periodLabel,
  periodOf,
  periodStart,
  yearPa,
} from "./time.js";

const at = (s: string) => new Date(s);

describe("time (§5.2, Panamá UTC−5)", () => {
  it("periodOf uses the Panamá date", () => {
    expect(periodOf(at("2026-12-01T04:59:59Z"))).toBe("2026-11");
    expect(periodOf(at("2026-12-01T05:00:00Z"))).toBe("2026-12");
  });
  it("periodStart / periodEnd", () => {
    expect(periodStart("2027-02").toISOString()).toBe("2027-02-01T05:00:00.000Z");
    expect(periodEnd("2027-02").toISOString()).toBe("2027-03-01T05:00:00.000Z");
  });
  it("nextPeriod rolls the year", () => {
    expect(nextPeriod("2026-11")).toBe("2026-12");
    expect(nextPeriod("2026-12")).toBe("2027-01");
  });
  it("daysInPeriod handles leap years", () => {
    expect(daysInPeriod("2028-02")).toBe(29);
    expect(daysInPeriod("2027-02")).toBe(28);
    expect(daysInPeriod("2026-12")).toBe(31);
  });
  it("parsePeriod rejects anything but YYYY-MM", () => {
    expect(parsePeriod("2026-01")).toEqual({ year: 2026, month: 1 });
    expect(() => parsePeriod("2026-13")).toThrow(RangeError);
    expect(() => parsePeriod("2026-00")).toThrow(RangeError);
    expect(() => parsePeriod("2026-1")).toThrow(RangeError);
  });
  it("atPa sets HH:MM Panamá on the Panamá date", () => {
    expect(atPa(at("2027-01-01T12:35Z"), 9, 0).toISOString()).toBe("2027-01-01T14:00:00.000Z");
    // 23:30 Panamá on 31 Dec is still 31 Dec
    expect(atPa(at("2027-01-01T04:30Z"), 9, 0).toISOString()).toBe("2026-12-31T14:00:00.000Z");
  });
  it("dayStartPa and addDaysPa", () => {
    expect(dayStartPa(at("2027-01-01T04:30Z")).toISOString()).toBe("2026-12-31T05:00:00.000Z");
    expect(addDaysPa(at("2027-01-01T05:00Z"), 3).toISOString()).toBe("2027-01-04T05:00:00.000Z");
  });
  it("addMonths clamps to the end of the month (clientes rule)", () => {
    expect(addMonths(at("2026-01-31T15:00Z"), 1).toISOString()).toBe("2026-02-28T15:00:00.000Z");
    expect(addMonths(at("2026-11-07T15:00Z"), 12).toISOString()).toBe("2027-11-07T15:00:00.000Z");
  });
  it("labels in Spanish", () => {
    expect(periodLabel("2026-11")).toBe("noviembre de 2026");
    expect(periodLabel("2027-01")).toBe("enero de 2027");
    expect(dateLabel(at("2027-01-06T05:00Z"))).toBe("6 de enero de 2027");
  });
  it("H8: the date shown for an exclusive deadline is the day before", () => {
    const due = dueDateOf(at("2027-01-07T05:00Z"));
    expect(dateLabel(due)).toBe("6 de enero de 2027");
    expect(isoDatePa(due)).toBe("2027-01-06");
    expect(due.toISOString()).toBe("2027-01-06T05:00:00.000Z");
  });
  it("M8: yearPa is the Panamá year", () => {
    expect(yearPa(at("2027-01-01T04:30Z"))).toBe(2026);
    expect(yearPa(at("2027-01-01T05:00Z"))).toBe(2027);
  });
});
