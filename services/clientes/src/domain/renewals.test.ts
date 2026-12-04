import { describe, expect, it } from "vitest";

import { checkRenewal, daysLeft, expiryInstant, panamaDate, RenewalError, renewalState, suggestNextExpiry, summarize } from "./renewals.js";

const now = new Date("2026-12-04T15:00:00Z"); // 10:00 Panamá, 4 Dec

describe("dates", () => {
  it("an expiry date covers the whole Panamá day", () => {
    expect(expiryInstant("2027-02-15").toISOString()).toBe("2027-02-16T04:59:59.999Z");
    expect(panamaDate(expiryInstant("2027-02-15"))).toBe("2027-02-15");
    expect(panamaDate(new Date("2026-12-05T03:00:00Z"))).toBe("2026-12-04");
  });
  it("rejects impossible dates", () => {
    expect(() => expiryInstant("2027-02-30")).toThrow(RangeError);
    expect(() => expiryInstant("15/02/2027")).toThrow(RangeError);
  });
  it("counts whole Panamá days", () => {
    expect(daysLeft(expiryInstant("2026-12-04"), now)).toBe(0);
    expect(daysLeft(expiryInstant("2026-12-03"), now)).toBe(-1);
    expect(daysLeft(expiryInstant("2027-02-02"), now)).toBe(60);
    expect(daysLeft(expiryInstant("2026-12-05"), new Date("2026-12-05T04:30:00Z"))).toBe(1); // 23:30 of the 4th in Panamá
  });
});

describe("renewalState", () => {
  const row = (date: string, status: "vigente" | "renovado" = "vigente", noticeDays = 60) => ({ status, expiresAt: expiryInstant(date), noticeDays });
  it("al día, por vencer (≤ notice days), vencido, cerrado", () => {
    expect(renewalState(row("2027-02-03"), now)).toBe("al_dia");
    expect(renewalState(row("2027-02-02"), now)).toBe("por_vencer");
    expect(renewalState(row("2026-12-04"), now)).toBe("por_vencer");
    expect(renewalState(row("2026-12-03"), now)).toBe("vencido");
    expect(renewalState(row("2026-12-03", "renovado"), now)).toBe("cerrado");
    expect(renewalState(row("2026-12-20", "vigente", 10), now)).toBe("al_dia");
  });
  it("summarizes", () => {
    expect(summarize([row("2027-06-01"), row("2027-01-01"), row("2026-11-01"), row("2026-11-01", "renovado")], now)).toEqual({ al_dia: 1, por_vencer: 1, vencido: 1, cerrado: 1 });
  });
});

describe("renewing", () => {
  it("needs an open row and a later date", () => {
    const current = { status: "vigente" as const, expiresAt: expiryInstant("2027-01-31") };
    expect(() => checkRenewal(current, expiryInstant("2028-01-31"))).not.toThrow();
    expect(() => checkRenewal(current, expiryInstant("2027-01-31"))).toThrow(/posterior/);
    expect(() => checkRenewal({ ...current, status: "renovado" }, expiryInstant("2028-01-31"))).toThrow(RenewalError);
  });
  it("suggests the same day a term later, clamped", () => {
    expect(suggestNextExpiry(expiryInstant("2027-01-31"))).toBe("2028-01-31");
    expect(suggestNextExpiry(expiryInstant("2027-01-31"), 1)).toBe("2027-02-28");
    expect(suggestNextExpiry(expiryInstant("2027-11-15"), 3)).toBe("2028-02-15");
    expect(suggestNextExpiry(expiryInstant("2028-02-29"), 12)).toBe("2029-02-28");
  });
});
