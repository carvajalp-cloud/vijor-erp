import { describe, expect, it } from "vitest";

import { addMonths, daysLeft, effectiveEnd, noticeDue, renew, renewalDue, withinGuarantee } from "./lifecycle.js";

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
});
