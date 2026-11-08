import { describe, expect, it } from "vitest";

import { abs, add, d, Decimal, eq, isMoneyString, isNegative, isPositive, isZero, money, neg, sub, sumMoney, taxOf } from "./money.js";

describe("money", () => {
  it("money rounds half-up to the cent and never prints -0.00", () => {
    expect(money("1.005")).toBe("1.01");
    expect(money(d("2.344"))).toBe("2.34");
    expect(money("-0.001")).toBe("0.00");
    expect(money(3)).toBe("3.00");
    expect(money(new Decimal("-1.005"))).toBe("-1.01");
  });
  it("add / sub / neg / abs are exact", () => {
    expect(add("0.10", "0.20")).toBe("0.30");
    expect(sub("488.46", "401.25")).toBe("87.21");
    expect(neg("12.50")).toBe("-12.50");
    expect(neg("0.00")).toBe("0.00");
    expect(abs("-37.50")).toBe("37.50");
  });
  it("predicates", () => {
    expect(isZero("0.00")).toBe(true);
    expect(isZero("0.01")).toBe(false);
    expect(isPositive("0.01")).toBe(true);
    expect(isPositive("0.00")).toBe(false);
    expect(isNegative("-0.01")).toBe(true);
    expect(isNegative("0.00")).toBe(false);
    expect(eq("1.5", "1.50")).toBe(true);
  });
  it("sumMoney", () => {
    expect(sumMoney(["452.50", "484.18"])).toBe("936.68");
    expect(sumMoney([])).toBe("0.00");
  });
  it("isMoneyString accepts at most 2 decimals", () => {
    expect(isMoneyString("12")).toBe(true);
    expect(isMoneyString("-12.50")).toBe(true);
    expect(isMoneyString("1.005")).toBe(false);
    expect(isMoneyString("1e3")).toBe(false);
    expect(isMoneyString(" 1.00")).toBe(false);
  });
  it("taxOf = money(base × rate), half-up", () => {
    expect(taxOf("456.50", "0.07")).toBe("31.96"); // 31.955
    expect(taxOf("100.00", "0.07")).toBe("7.00");
    expect(taxOf("356.25", "0.07")).toBe("24.94"); // 24.9375
  });
});
