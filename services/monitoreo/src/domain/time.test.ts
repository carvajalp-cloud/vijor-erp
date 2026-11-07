import { describe, expect, it } from "vitest";

import {
  addDays,
  fromPanama,
  panamaDay,
  panamaPeriod,
  parseHHMM,
  parsePeriod,
  periodEnd,
  periodStart,
  previousPeriod,
  toPanama,
} from "./time.js";

describe("Panamá time (verbatim copy of mesa)", () => {
  it("is a fixed UTC-5 offset", () => {
    expect(fromPanama(2026, 11, 12, 8, 0).toISOString()).toBe("2026-11-12T13:00:00.000Z");
    expect(fromPanama(2026, 11, 12).toISOString()).toBe("2026-11-12T05:00:00.000Z");
    expect(toPanama(new Date("2026-11-13T02:30:00.000Z"))).toEqual({
      year: 2026,
      month: 11,
      day: 12,
      weekday: 4,
      hour: 21,
      minute: 30,
    });
    expect(panamaDay(new Date("2026-11-13T02:30:00.000Z"))).toBe("2026-11-12");
    expect(panamaDay(new Date("2026-01-05T15:00:00.000Z"))).toBe("2026-01-05");
  });

  it("adds whole days and parses HH:MM", () => {
    expect(addDays(new Date("2026-11-12T13:00:00.000Z"), 3).toISOString()).toBe("2026-11-15T13:00:00.000Z");
    expect(addDays(new Date("2026-11-12T13:00:00.000Z"), -1).toISOString()).toBe("2026-11-11T13:00:00.000Z");
    expect(parseHHMM("08:30")).toEqual({ hour: 8, minute: 30 });
    expect(() => parseHHMM("8:30")).toThrow("invalid time 8:30");
  });
});

describe("Panamá periods", () => {
  it("previousPeriod is the Panamá month before now", () => {
    expect(previousPeriod(new Date("2026-11-01T11:00:00Z"))).toBe("2026-10");
    expect(previousPeriod(new Date("2027-01-01T11:00:00Z"))).toBe("2026-12");
    // 2026-11-01T04:59Z is still 31 October 23:59 in Panamá.
    expect(previousPeriod(new Date("2026-11-01T04:59:00Z"))).toBe("2026-09");
  });

  it("periodEnd is the exclusive first instant of the next Panamá month", () => {
    expect(periodEnd("2026-10").toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(periodEnd("2026-12").toISOString()).toBe("2027-01-01T05:00:00.000Z");
    expect(periodEnd("2027-02").toISOString()).toBe("2027-03-01T05:00:00.000Z");
  });

  it("periodStart is the first instant of the Panamá month", () => {
    expect(periodStart("2026-10").toISOString()).toBe("2026-10-01T05:00:00.000Z");
    expect(periodStart("2027-01").toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });

  it("panamaPeriod switches at Panamá midnight, not at UTC midnight", () => {
    expect(panamaPeriod(new Date("2026-11-01T04:59:59.999Z"))).toBe("2026-10");
    expect(panamaPeriod(new Date("2026-11-01T05:00:00.000Z"))).toBe("2026-11");
    expect(panamaPeriod(periodEnd("2026-12"))).toBe("2027-01");
  });

  it("parses YYYY-MM and rejects anything else", () => {
    expect(parsePeriod("2026-01")).toEqual({ year: 2026, month: 1 });
    expect(parsePeriod("2026-12")).toEqual({ year: 2026, month: 12 });
    expect(() => periodEnd("2026-13")).toThrow("invalid period 2026-13");
    expect(() => periodStart("2026-00")).toThrow("invalid period 2026-00");
    expect(() => parsePeriod("2026-1")).toThrow("invalid period 2026-1");
    expect(() => parsePeriod("26-10")).toThrow("invalid period 26-10");
  });
});
