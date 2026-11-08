import { describe, expect, it } from "vitest";

import { daysInMonth, fromPanama, nextBackupAt, nextDrillAt, panamaParts, parseSetId, setIdOf, shouldCatchUp } from "./schedule.js";

const d = (iso: string): Date => new Date(iso);

describe("schedule (CONTRACT §13.1.2)", () => {
  it("T-SCH1 setIdOf / parseSetId round trip", () => {
    expect(setIdOf(d("2026-11-08T07:00:30Z"))).toBe("2026-11-08T0700Z");
    expect(parseSetId("2026-11-08T0700Z").toISOString()).toBe("2026-11-08T07:00:00.000Z");
  });
  it("T-SCH2 next backup later the same day", () => {
    expect(nextBackupAt(d("2026-11-08T06:59:00Z"), 2).toISOString()).toBe("2026-11-08T07:00:00.000Z");
  });
  it("T-SCH3 strictly after now", () => {
    expect(nextBackupAt(d("2026-11-08T07:00:00Z"), 2).toISOString()).toBe("2026-11-09T07:00:00.000Z");
  });
  it("T-SCH4 at Panamá midnight", () => {
    expect(nextBackupAt(d("2026-11-08T05:00:00Z"), 2).toISOString()).toBe("2026-11-08T07:00:00.000Z");
  });
  it("T-SCH5 across the year end", () => {
    expect(nextBackupAt(d("2026-12-31T23:30:00Z"), 2).toISOString()).toBe("2027-01-01T07:00:00.000Z");
  });
  it("T-SCH6 drill next month", () => {
    expect(nextDrillAt(d("2026-11-08T10:00:00Z"), 1, 4).toISOString()).toBe("2026-12-01T09:00:00.000Z");
  });
  it("T-SCH7 drill later the same day", () => {
    expect(nextDrillAt(d("2026-12-01T08:59:00Z"), 1, 4).toISOString()).toBe("2026-12-01T09:00:00.000Z");
  });
  it("T-SCH8 drill strictly after now, across the year", () => {
    expect(nextDrillAt(d("2026-12-01T09:00:00Z"), 1, 4).toISOString()).toBe("2027-01-01T09:00:00.000Z");
  });
  it("T-SCH9 catch-up after 26 h", () => {
    const now = d("2026-11-08T12:00:00Z");
    expect(shouldCatchUp(null, now)).toBe(true);
    expect(shouldCatchUp(new Date(now.getTime() - 25 * 3_600_000), now)).toBe(false);
    expect(shouldCatchUp(new Date(now.getTime() - 27 * 3_600_000), now)).toBe(true);
  });
  it("T-SCH10 parseSetId rejects bad ids", () => {
    expect(() => parseSetId("2026-11-08T07:00Z")).toThrow("invalid set id: 2026-11-08T07:00Z");
    expect(() => parseSetId("2026-02-30T0700Z")).toThrow("invalid set id");
    expect(() => parseSetId("2026-13-01T0700Z")).toThrow("invalid set id");
    expect(() => parseSetId("2026-11-32T0700Z")).toThrow("invalid set id");
    expect(() => parseSetId("2026-11-08T2400Z")).toThrow("invalid set id");
    expect(() => parseSetId("2026-11-08T0760Z")).toThrow("invalid set id");
    expect(() => parseSetId("2026-00-08T0700Z")).toThrow("invalid set id");
    expect(() => parseSetId("2026-11-00T0700Z")).toThrow("invalid set id");
  });
  it("validates hours, days and dates", () => {
    expect(() => nextBackupAt(d("2026-11-08T00:00:00Z"), 24)).toThrow(RangeError);
    expect(() => nextBackupAt(d("2026-11-08T00:00:00Z"), 1.5)).toThrow(RangeError);
    expect(() => nextDrillAt(d("2026-11-08T00:00:00Z"), 29, 4)).toThrow(RangeError);
    expect(() => nextDrillAt(d("2026-11-08T00:00:00Z"), 0, 4)).toThrow(RangeError);
    expect(() => setIdOf(new Date(Number.NaN))).toThrow("invalid date");
  });
  it("Panamá helpers use a fixed −5 h offset", () => {
    expect(panamaParts(d("2026-11-06T03:00:00Z"))).toEqual({ y: 2026, m: 11, d: 5, h: 22, min: 0 });
    expect(fromPanama(2026, 13, 1, 4).toISOString()).toBe("2027-01-01T09:00:00.000Z");
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(parseSetId("2028-02-29T0700Z").toISOString()).toBe("2028-02-29T07:00:00.000Z");
  });
});
