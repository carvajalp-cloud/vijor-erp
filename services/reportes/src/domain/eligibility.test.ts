import { describe, expect, it } from "vitest";

import { contractInForce, eligibleForPeriod } from "./eligibility.js";
import { periodBounds } from "./time.js";

const at = (s: string) => new Date(s);
const c = (startAt: string, endAt: string, effectiveEndAt: string | null = null, status = "activo") => ({
  startAt: at(startAt),
  endAt: at(endAt),
  effectiveEndAt: effectiveEndAt ? at(effectiveEndAt) : null,
  status,
});

describe("eligibleForPeriod (§8.1 table, D19)", () => {
  it("T-E1 started in the middle of the month", () => {
    expect(eligibleForPeriod([c("2026-11-20T15:00:00Z", "2027-11-20T15:00:00Z")], "2026-11")).toBe(true);
  });
  it("T-E2 starts at PA Dec 1 00:00 → not November", () => {
    expect(eligibleForPeriod([c("2026-12-01T05:00:00Z", "2027-12-01T05:00:00Z")], "2026-11")).toBe(false);
  });
  it("T-E3 effective end exactly at the period start", () => {
    expect(eligibleForPeriod([c("2026-01-01T05:00:00Z", "2027-01-01T05:00:00Z", "2026-11-01T05:00:00Z", "cancelado")], "2026-11")).toBe(false);
  });
  it("T-E4 effective end one second into the period", () => {
    expect(eligibleForPeriod([c("2026-01-01T05:00:00Z", "2027-01-01T05:00:00Z", "2026-11-01T05:00:01Z", "cancelado")], "2026-11")).toBe(true);
  });
  it("T-E5 cancelled, no effective end, ended in October", () => {
    expect(eligibleForPeriod([c("2025-10-31T05:00:00Z", "2026-10-31T05:00:00Z", null, "cancelado")], "2026-11")).toBe(false);
  });
  it("T-E6 no contract", () => {
    expect(eligibleForPeriod([], "2026-11")).toBe(false);
  });
  it("any contract in force is enough; suspended status does not matter", () => {
    const old = c("2025-01-01T05:00:00Z", "2026-01-01T05:00:00Z");
    const live = c("2026-01-01T05:00:00Z", "2027-01-01T05:00:00Z", undefined, "por_vencer");
    expect(eligibleForPeriod([old, live], "2026-11")).toBe(true);
    expect(contractInForce(old, periodBounds("2026-11"))).toBe(false);
  });
});
