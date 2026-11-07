import { describe, expect, it } from "vitest";

import { d, isPositive, maxMoney, minMoney, money, percentLabel, sumMoney } from "./money.js";

describe("money (§5.1)", () => {
  it("rounds half-up to the cent", () => {
    expect(money(d("31.675"))).toBe("31.68");
    expect(money(d("31.674"))).toBe("31.67");
    expect(money(d(0.005))).toBe("0.01");
  });
  it("keeps negatives with 2 dp", () => {
    expect(money(d("-33.2"))).toBe("-33.20");
  });
  it("never prints a negative zero", () => {
    expect(money(d("-0.004"))).toBe("0.00");
    expect(money(d(-0))).toBe("0.00");
  });
  it("sums decimal strings", () => {
    expect(sumMoney([])).toBe("0.00");
    expect(sumMoney(["1.10", "-0.10"])).toBe("1.00");
    expect(sumMoney(["0.10", "0.20"])).toBe("0.30");
  });
  it("isPositive means > 0.00", () => {
    expect(isPositive("0.01")).toBe(true);
    expect(isPositive("0.00")).toBe(false);
    expect(isPositive("-1.00")).toBe(false);
  });
  it("min/max and percent label", () => {
    expect(minMoney("1.5", "2")).toBe("1.50");
    expect(maxMoney("1.5", "2")).toBe("2.00");
    expect(percentLabel("10.00")).toBe("10");
    expect(percentLabel("7.50")).toBe("7.5");
  });
});
