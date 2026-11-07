import { describe, expect, it } from "vitest";

import { countsAsCommitted, isExtraVisit, periodEnd, periodLabel, periodStart, quotaPeriod, quotaView } from "./quota.js";

describe("Panamá month periods (decision 28)", () => {
  it("buckets by the Panamá calendar month", () => {
    expect(quotaPeriod(new Date("2026-12-01T03:00:00.000Z"))).toBe("2026-11"); // Nov 30 22:00 Panamá
    expect(quotaPeriod(new Date("2026-12-01T05:00:00.000Z"))).toBe("2026-12");
    expect(quotaPeriod(new Date("2027-01-05T15:00:00.000Z"))).toBe("2027-01");
  });

  it("period bounds (end exclusive), December rolls over", () => {
    expect(periodStart("2026-11").toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(periodEnd("2026-11").toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(periodEnd("2026-12").toISOString()).toBe("2027-01-01T05:00:00.000Z");
    expect(() => periodStart("2026-13")).toThrow(/invalid period/);
    expect(() => periodEnd("11-2026")).toThrow(/invalid period/);
  });

  it("labels a period in Spanish", () => {
    expect(periodLabel("2026-11")).toBe("noviembre de 2026");
    expect(periodLabel("2027-01")).toBe("enero de 2027");
    expect(periodLabel("2027-12")).toBe("diciembre de 2027");
  });
});

describe("included visits", () => {
  it("a visit is extra once the committed visits reach the included ones", () => {
    expect(isExtraVisit(2, 2)).toBe(true);
    expect(isExtraVisit(1, 2)).toBe(false);
    expect(isExtraVisit(0, 0)).toBe(true);
  });

  it("committed = non-extra soporte|preventiva not cancelada|no_show", () => {
    expect(countsAsCommitted({ kind: "soporte", status: "confirmada", billableExtra: false })).toBe(true);
    expect(countsAsCommitted({ kind: "preventiva", status: "hecha", billableExtra: false })).toBe(true);
    expect(countsAsCommitted({ kind: "soporte", status: "confirmada", billableExtra: true })).toBe(false);
    expect(countsAsCommitted({ kind: "soporte", status: "cancelada", billableExtra: false })).toBe(false);
    expect(countsAsCommitted({ kind: "soporte", status: "no_show", billableExtra: false })).toBe(false);
    expect(countsAsCommitted({ kind: "preventa", status: "hecha", billableExtra: false })).toBe(false);
  });

  it("quotaView arithmetic: reserved = committed − used, available = included − committed", () => {
    const q = { accountId: "a", period: "2026-11", contractId: "c", included: 2, used: 1 };
    expect(quotaView(q, 2, 1)).toEqual({ accountId: "a", period: "2026-11", contractId: "c", included: 2, used: 1, committed: 2, reserved: 1, extra: 1, available: 0 });
    expect(quotaView({ ...q, used: 0 }, 0, 0)).toMatchObject({ reserved: 0, available: 2, extra: 0 });
    expect(quotaView({ ...q, included: 1, used: 1, contractId: null }, 0, 0)).toMatchObject({ reserved: 0, available: 1, contractId: null });
    expect(quotaView({ ...q, included: 2 }, 3, 1)).toMatchObject({ available: 0, reserved: 2 });
  });
});
