import { describe, expect, it } from "vitest";

import { compareMoneyDesc, d, isPositive, money, subMoney, sumMoney } from "./money.js";

describe("money", () => {
  it("rounds half-up to the cent and never prints -0.00", () => {
    expect(money(d("31.675"))).toBe("31.68");
    expect(money(d("31.674"))).toBe("31.67");
    expect(money(d("-33.2"))).toBe("-33.20");
    expect(money(d("-0.004"))).toBe("0.00");
  });
  it("sums and subtracts decimal strings", () => {
    expect(sumMoney([])).toBe("0.00");
    expect(sumMoney(["0.10", "0.20"])).toBe("0.30");
    expect(subMoney("401.25", "401.25")).toBe("0.00");
    expect(subMoney("375", "400")).toBe("-25.00");
  });
  it("isPositive and compareMoneyDesc", () => {
    expect(isPositive("0.01")).toBe(true);
    expect(isPositive("0.00")).toBe(false);
    expect(["1.00", "10.00", "2.50"].sort(compareMoneyDesc)).toEqual(["10.00", "2.50", "1.00"]);
  });
});
