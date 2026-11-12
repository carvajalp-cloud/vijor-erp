import { describe, expect, it } from "vitest";

import { panamaPeriod, periodOk, usageDecision } from "./usage.js";

const prev = { usersCounted: 30, devicesCounted: 12, servers: 2, detailUrl: null, revision: 1 };

describe("usageDecision (CONTRACT §6.7)", () => {
  it("first report → nuevo", () => {
    expect(usageDecision(null, prev)).toEqual({ kind: "nuevo" });
  });
  it("same values → sin_cambio", () => {
    expect(usageDecision(prev, { usersCounted: 30, devicesCounted: 12, servers: 2, detailUrl: null })).toEqual({ kind: "sin_cambio" });
  });
  it.each([
    ["users", { usersCounted: 31 }],
    ["devices", { devicesCounted: 11 }],
    ["servers", { servers: 3 }],
    ["detailUrl", { detailUrl: "https://netops.example.test/u/1" }],
  ])("a changed %s → corregido with revision + 1", (_n, change) => {
    const next = { usersCounted: 30, devicesCounted: 12, servers: 2, detailUrl: null, ...change };
    expect(usageDecision({ ...prev, revision: 2 }, next)).toEqual({ kind: "corregido", revision: 3 });
  });
});

describe("periodOk / panamaPeriod (§6.7)", () => {
  const now = new Date("2026-11-10T15:00:00Z");
  it.each([
    ["2026-11", true],
    ["2026-12", true],
    ["2027-01", false],
    ["2024-11", true],
    ["2024-10", false],
    ["2026-13", false],
    ["nov-2026", false],
  ])("%s → %s", (period, ok) => {
    expect(periodOk(period, now)).toBe(ok);
  });

  it("the month is Panamá's (UTC−5)", () => {
    expect(panamaPeriod(new Date("2026-12-01T04:59:59Z"))).toBe("2026-11");
    expect(panamaPeriod(new Date("2026-12-01T05:00:00Z"))).toBe("2026-12");
  });
});
