import { describe, expect, it } from "vitest";

import { activeAt, addMonths, daysLeft, effectiveEnd, inForceAt, noticeDue, renew, renewalDue, serviceEnded, withinGuarantee } from "./lifecycle.js";

const d = (s: string) => new Date(s);

describe("contract lifecycle", () => {
  const start = d("2026-11-06T15:00:00Z");
  const end = addMonths(start, 12);

  it("12-month term", () => {
    expect(end.toISOString()).toBe("2027-11-06T15:00:00.000Z");
    expect(addMonths(d("2027-01-31T00:00:00Z"), 1).toISOString()).toBe("2027-02-28T00:00:00.000Z");
  });

  it("60-day notice is due once inside the window", () => {
    const c = { endAt: end, noticeSentAt: null, status: "activo" };
    expect(noticeDue(c, d("2027-08-01T00:00:00Z"))).toBe(false); // 97 days left
    expect(noticeDue(c, d("2027-09-10T00:00:00Z"))).toBe(true); // 58 days left
    expect(daysLeft(end, d("2027-09-07T15:00:00Z"))).toBe(60);
    expect(noticeDue({ ...c, noticeSentAt: d("2027-09-10T00:00:00Z") }, d("2027-09-11T00:00:00Z"))).toBe(false);
    expect(noticeDue({ ...c, status: "cancelado" }, d("2027-09-10T00:00:00Z"))).toBe(false);
  });

  it("auto-renews at the end of term unless cancelled", () => {
    const c = { endAt: end, autoRenew: true, status: "activo", termMonths: 12 };
    expect(renewalDue(c, d("2027-11-06T14:59:00Z"))).toBe(false);
    expect(renewalDue(c, d("2027-11-06T15:00:00Z"))).toBe(true);
    expect(renewalDue({ ...c, autoRenew: false }, d("2027-11-07T00:00:00Z"))).toBe(false);
    expect(renewalDue({ ...c, status: "cancelado" }, d("2027-11-07T00:00:00Z"))).toBe(false);
    expect(renew(c).toISOString()).toBe("2028-11-06T15:00:00.000Z");
  });

  it("first-month guarantee: cancelling within 30 days ends immediately and flags the credit", () => {
    expect(withinGuarantee(start, d("2026-12-06T15:00:00Z"))).toBe(true);
    expect(withinGuarantee(start, d("2026-12-06T15:00:01Z"))).toBe(false);
    expect(effectiveEnd({ startAt: start, endAt: end }, d("2026-11-20T00:00:00Z")).toISOString()).toBe("2026-11-20T00:00:00.000Z");
    expect(effectiveEnd({ startAt: start, endAt: end }, d("2027-03-01T00:00:00Z")).toISOString()).toBe(end.toISOString());
  });

  it("active at an instant: open status, already started, not past the effective end (CONTRACT §0)", () => {
    const c = { status: "activo", startAt: start, effectiveEndAt: null };
    expect(activeAt(c, d("2026-11-06T15:00:00Z"))).toBe(true);
    expect(activeAt(c, d("2026-11-06T14:59:59Z"))).toBe(false);
    expect(activeAt({ ...c, status: "renovado" }, d("2027-12-01T00:00:00Z"))).toBe(true);
    expect(activeAt({ ...c, status: "por_vencer" }, d("2027-10-01T00:00:00Z"))).toBe(true);
    expect(activeAt({ ...c, status: "cancelado", effectiveEndAt: end }, d("2027-01-01T00:00:00Z"))).toBe(false);
    expect(activeAt({ ...c, effectiveEndAt: d("2026-12-01T00:00:00Z") }, d("2026-11-30T23:59:59Z"))).toBe(true);
    expect(activeAt({ ...c, effectiveEndAt: d("2026-12-01T00:00:00Z") }, d("2026-12-01T00:00:00Z"))).toBe(false);
  });

  // a cancellation as cancel() stores it
  const cancelledAt = (at: Date) => ({ status: "cancelado", effectiveEndAt: effectiveEnd({ startAt: start, endAt: end }, at), withinGuarantee: withinGuarantee(start, at) });

  it("in force: an open status, or a cancellation outside the guarantee until the end of the term (trap #46)", () => {
    const open = { effectiveEndAt: null, withinGuarantee: null };
    expect(inForceAt({ ...open, status: "activo" }, d("2030-01-01T00:00:00Z"))).toBe(true);
    expect(inForceAt({ ...open, status: "por_vencer" }, start)).toBe(true);
    expect(inForceAt({ ...open, status: "renovado" }, start)).toBe(true);
    const late = cancelledAt(d("2027-03-01T00:00:00Z"));
    expect(late).toEqual({ status: "cancelado", effectiveEndAt: end, withinGuarantee: false });
    expect(inForceAt(late, d("2027-03-01T00:00:00Z"))).toBe(true);
    expect(inForceAt(late, d("2027-11-06T14:59:59Z"))).toBe(true);
    expect(inForceAt(late, end)).toBe(false);
    expect(inForceAt({ status: "cancelado", effectiveEndAt: null, withinGuarantee: false }, start)).toBe(false);
  });

  it("a cancellation inside the guarantee ends the service at once, even against an earlier instant (concurrent cancellations)", () => {
    const early = cancelledAt(d("2026-11-20T00:00:00.002Z"));
    expect(early).toEqual({ status: "cancelado", effectiveEndAt: d("2026-11-20T00:00:00.002Z"), withinGuarantee: true });
    expect(inForceAt(early, d("2026-11-20T00:00:00.002Z"))).toBe(false);
    expect(inForceAt(early, d("2026-11-20T00:00:00.001Z"))).toBe(false);
  });

  it("the account's service ends only when no contract is in force any more (trap #45)", () => {
    const late = cancelledAt(d("2027-03-01T00:00:00Z"));
    const early = cancelledAt(d("2026-11-20T00:00:00Z"));
    expect(serviceEnded([early], d("2026-11-20T00:00:00Z"))).toBe(true);
    expect(serviceEnded([late, early], d("2027-03-01T00:00:00Z"))).toBe(false);
    expect(serviceEnded([late, early], end)).toBe(true);
    expect(serviceEnded([early, { status: "renovado", effectiveEndAt: null, withinGuarantee: null }], d("2028-01-01T00:00:00Z"))).toBe(false);
    expect(serviceEnded([], start)).toBe(false); // an account without contracts is never closed by this rule
  });
});
