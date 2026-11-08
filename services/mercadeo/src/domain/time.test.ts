import { describe, expect, it } from "vitest";

import {
  addDaysPa,
  addHours,
  atPa,
  dateLabel,
  dayStartPa,
  fromPa,
  isoDatePa,
  paParts,
  parseDatePa,
  parsePeriod,
  periodOf,
  weekdayDateLabel,
} from "./time.js";

const at = (s: string) => new Date(s);

describe("time (Panamá UTC−5)", () => {
  it("periodOf uses the Panamá date", () => {
    expect(periodOf(at("2026-12-01T04:59:59Z"))).toBe("2026-11");
    expect(periodOf(at("2026-12-01T05:00:00Z"))).toBe("2026-12");
  });
  it("parsePeriod rejects anything but YYYY-MM", () => {
    expect(parsePeriod("2026-01")).toEqual({ year: 2026, month: 1 });
    expect(() => parsePeriod("2026-13")).toThrow(RangeError);
    expect(() => parsePeriod("2026-1")).toThrow(RangeError);
  });
  it("atPa / dayStartPa / fromPa", () => {
    expect(atPa(at("2027-01-01T04:30Z"), 9, 0).toISOString()).toBe("2026-12-31T14:00:00.000Z");
    expect(dayStartPa(at("2027-01-01T04:30Z")).toISOString()).toBe("2026-12-31T05:00:00.000Z");
    expect(fromPa(2026, 11, 9, 8, 0).toISOString()).toBe("2026-11-09T13:00:00.000Z");
  });
  it("addDaysPa and addHours", () => {
    expect(addDaysPa(at("2027-01-01T05:00Z"), 3).toISOString()).toBe("2027-01-04T05:00:00.000Z");
    expect(addHours(at("2027-01-01T05:00Z"), 24).toISOString()).toBe("2027-01-02T05:00:00.000Z");
  });
  it("paParts gives the Panamá weekday, minute and date", () => {
    const p = paParts(at("2026-11-09T22:59:59Z"));
    expect(p.isoDate).toBe("2026-11-09");
    expect(p.weekday).toBe(1);
    expect(p.minuteOfDay).toBeCloseTo(17 * 60 + 59 + 59 / 60, 9);
    expect(paParts(at("2026-11-16T04:00Z"))).toEqual({ isoDate: "2026-11-15", weekday: 0, minuteOfDay: 23 * 60 });
  });
  it("isoDatePa and parseDatePa", () => {
    expect(isoDatePa(at("2027-01-01T04:30Z"))).toBe("2026-12-31");
    expect(parseDatePa("2026-11-16").toISOString()).toBe("2026-11-16T05:00:00.000Z");
    expect(() => parseDatePa("2026-02-30")).toThrow(RangeError);
    expect(() => parseDatePa("16/11/2026")).toThrow(RangeError);
  });
  it("labels in Spanish", () => {
    expect(dateLabel(at("2027-01-06T05:00Z"))).toBe("6 de enero de 2027");
    expect(weekdayDateLabel(at("2026-11-16T15:00Z"))).toBe("lunes, 16 de noviembre");
    expect(weekdayDateLabel(at("2026-11-19T04:59Z"))).toBe("miércoles, 18 de noviembre");
  });
});
