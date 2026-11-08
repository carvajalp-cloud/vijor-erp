import { describe, expect, it } from "vitest";

import { backoffMinutes, freshnessDeadline, reportDue } from "./schedule.js";

const at = (s: string) => new Date(s);

describe("reportDue (§8.1 table, D18)", () => {
  it("T-S1 day 1 08:00 PA → November due, not late", () => {
    const due = reportDue(at("2026-12-01T13:00:00Z"), 8);
    expect(due).toEqual({ period: "2026-11", dueAt: at("2026-12-01T13:00:00Z"), late: false });
  });
  it("T-S2 07:59:59 PA → not due", () => {
    expect(reportDue(at("2026-12-01T12:59:59Z"), 8)).toBeNull();
  });
  it("T-S3 Nov 30 23:59 PA → the November report is not due yet", () => {
    // Contract row expects `null`; by the D18 rule (catch-up for the rest of the month, cf. T-S6) the instant is
    // still inside November's catch-up window for October. What matters: November is not due. Reported as deviation.
    const due = reportDue(at("2026-12-01T04:59:59Z"), 8);
    expect(due?.period).not.toBe("2026-11");
    expect(due).toEqual({ period: "2026-10", dueAt: at("2026-11-01T13:00:00Z"), late: true });
  });
  it("T-S4 January 1 → December, year rolls back", () => {
    expect(reportDue(at("2027-01-01T13:00:00Z"), 8)).toEqual({ period: "2026-12", dueAt: at("2027-01-01T13:00:00Z"), late: false });
  });
  it("T-S5 Dec 2 00:00 PA → late", () => {
    expect(reportDue(at("2026-12-02T05:00:00Z"), 8)).toEqual({ period: "2026-11", dueAt: at("2026-12-01T13:00:00Z"), late: true });
  });
  it("T-S5b one millisecond before day 2 → not late", () => {
    expect(reportDue(at("2026-12-02T04:59:59.999Z"), 8)?.late).toBe(false);
  });
  it("T-S6 Dec 31 → November, late", () => {
    expect(reportDue(at("2026-12-31T23:00:00Z"), 8)).toEqual({ period: "2026-11", dueAt: at("2026-12-01T13:00:00Z"), late: true });
  });
  it("sendHour is validated", () => {
    expect(() => reportDue(at("2026-12-01T13:00:00Z"), 24)).toThrow(RangeError);
    expect(() => reportDue(at("2026-12-01T13:00:00Z"), 7.5)).toThrow(RangeError);
    expect(reportDue(at("2026-12-01T05:00:00Z"), 0)?.period).toBe("2026-11");
  });
});

describe("backoff and freshness", () => {
  it("T-S7 backoff 1..6 → 5, 15, 30, 60, 60, 60", () => {
    expect([1, 2, 3, 4, 5, 6].map(backoffMinutes)).toEqual([5, 15, 30, 60, 60, 60]);
    expect(backoffMinutes(0)).toBe(5);
  });
  it("freshnessDeadline adds the wait", () => {
    expect(freshnessDeadline(at("2026-12-01T13:00:00Z"), 120).toISOString()).toBe("2026-12-01T15:00:00.000Z");
  });
});
