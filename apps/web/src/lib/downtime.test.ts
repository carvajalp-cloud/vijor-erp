import { describe, expect, it } from "vitest";

import { MAX_HOURS_PER_MONTH, MAX_SALES_PER_HOUR, downtimeLossCents, formatUsdCents, parseAmount } from "./downtime";

describe("downtime calculator", () => {
  it("is zero with empty, zero, negative or invalid input", () => {
    expect(downtimeLossCents("", "1")).toBe(0);
    expect(downtimeLossCents("0", "5")).toBe(0);
    expect(downtimeLossCents("100", "0")).toBe(0);
    expect(downtimeLossCents("-50", "2")).toBe(0);
    expect(downtimeLossCents("abc", "2")).toBe(0);
  });

  it("handles decimals with a dot or a comma, to the cent", () => {
    expect(downtimeLossCents("12.5", "1.5")).toBe(1875);
    expect(downtimeLossCents("12,5", "1,5")).toBe(1875);
    expect(downtimeLossCents("33.33", "3")).toBe(9999);
    expect(formatUsdCents(1875)).toBe("US$18.75");
  });

  it("formats large numbers with thousands separators and caps absurd input", () => {
    expect(formatUsdCents(downtimeLossCents("1500", "4"))).toBe("US$6,000");
    expect(downtimeLossCents("1e30", "1e30")).toBe(MAX_SALES_PER_HOUR * MAX_HOURS_PER_MONTH * 100);
    expect(formatUsdCents(downtimeLossCents("1e30", "1e30"))).toBe("US$744,000,000");
    expect(parseAmount("Infinity", 10)).toBe(0);
  });
});
