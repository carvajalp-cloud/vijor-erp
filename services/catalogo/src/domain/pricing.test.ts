import { describe, expect, it } from "vitest";

import { installationPrice, monthlySupportFee, priceAt, promotionAvailable, promotionRemaining, tax } from "./pricing.js";

const d = (s: string) => new Date(s);

describe("priceAt", () => {
  const versions = [
    { price: "280.00", effectiveFrom: d("2026-01-01T00:00:00Z"), effectiveTo: d("2026-06-01T00:00:00Z") },
    { price: "300.00", effectiveFrom: d("2026-06-01T00:00:00Z"), effectiveTo: null },
    { price: "320.00", effectiveFrom: d("2027-01-01T00:00:00Z"), effectiveTo: null },
  ];
  it("picks the version in force, never a future one", () => {
    expect(priceAt(versions, d("2026-03-15T00:00:00Z"))).toBe("280.00");
    expect(priceAt(versions, d("2026-06-01T00:00:00Z"))).toBe("300.00");
    expect(priceAt(versions, d("2026-12-31T23:59:59Z"))).toBe("300.00");
    expect(priceAt(versions, d("2027-01-01T00:00:00Z"))).toBe("320.00");
  });
  it("returns null before any version exists", () => {
    expect(priceAt(versions, d("2025-12-31T00:00:00Z"))).toBeNull();
  });
  it("A1: works the same over an add-on history (closed 15.00, open 20.00)", () => {
    const addon = [
      { price: "15.00", effectiveFrom: d("2026-11-01T00:00:00Z"), effectiveTo: d("2026-11-20T00:00:00Z") },
      { price: "20.00", effectiveFrom: d("2026-11-20T00:00:00Z"), effectiveTo: null },
    ];
    expect(priceAt(addon, d("2026-11-19T00:00:00Z"))).toBe("15.00");
    expect(priceAt(addon, d("2026-11-20T00:00:00Z"))).toBe("20.00");
  });
});

describe("promotion: free installation for the first customers", () => {
  const promo = { active: true, cap: 10, used: 9, startsAt: d("2026-11-01T00:00:00Z"), endsAt: null };
  it("is available under the cap and in window", () => {
    expect(promotionAvailable(promo, d("2026-11-06T00:00:00Z"))).toBe(true);
    expect(promotionRemaining(promo)).toBe(1);
    expect(installationPrice(promo, "200.00", d("2026-11-06T00:00:00Z"))).toBe("0.00");
  });
  it("switches to the fallback price exactly when the cap is reached, or outside the window", () => {
    expect(installationPrice({ ...promo, used: 10 }, "200.00", d("2026-11-06T00:00:00Z"))).toBe("200.00");
    expect(installationPrice(promo, "200.00", d("2026-10-31T00:00:00Z"))).toBe("200.00");
    expect(installationPrice({ ...promo, endsAt: d("2026-11-05T00:00:00Z") }, "200.00", d("2026-11-06T00:00:00Z"))).toBe("200.00");
    expect(installationPrice({ ...promo, active: false }, "200.00", d("2026-11-06T00:00:00Z"))).toBe("200.00");
  });
});

describe("tax and fees", () => {
  it("ITBMS 7 % rounds half-up to the cent", () => {
    expect(tax("375.00", "0.07")).toBe("26.25");
    expect(tax("550.00", "0.07")).toBe("38.50");
    expect(tax("150.00", "0.07")).toBe("10.50");
    expect(tax("79.00", "0.07")).toBe("5.53");
    expect(tax("0.05", "0.07")).toBe("0.00");
    expect(tax("0.10", "0.07")).toBe("0.01");
  });
  it("monthly support fee adds the add-on price per user above the plan", () => {
    expect(monthlySupportFee("375.00", 15, 15, "20.00")).toBe("375.00");
    expect(monthlySupportFee("375.00", 15, 18, "20.00")).toBe("435.00");
    expect(monthlySupportFee("150.00", 5, 3, "20.00")).toBe("150.00");
    expect(monthlySupportFee("550.00", 25, 27, "20.00")).toBe("590.00");
  });
});
