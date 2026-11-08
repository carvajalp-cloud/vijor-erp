import { describe, expect, it } from "vitest";

import { dec, fmt2, isPositive, meanRounded, minus, percent1, sum } from "./money.js";

describe("money", () => {
  it("fmt2 rounds half-up and never prints -0.00", () => {
    expect(fmt2("1.005")).toBe("1.01");
    expect(fmt2(dec("2.344"))).toBe("2.34");
    expect(fmt2("-0.001")).toBe("0.00");
    expect(fmt2(3)).toBe("3.00");
  });
  it("sum and minus are exact", () => {
    expect(sum(["452.50", "484.18"])).toBe("936.68");
    expect(sum([])).toBe("0.00");
    expect(sum(["0.10", "0.20"])).toBe("0.30");
    expect(minus("936.68", "484.18")).toBe("452.50");
  });
  it("isPositive", () => {
    expect(isPositive("0.01")).toBe(true);
    expect(isPositive("0.00")).toBe(false);
    expect(isPositive("-1.00")).toBe(false);
  });
  it("percent1 is half-up to one decimal, null without a base", () => {
    expect(percent1(2, 3)).toBe(66.7);
    expect(percent1(1, 3)).toBe(33.3);
    expect(percent1(1, 8)).toBe(12.5);
    expect(percent1(1333, 2000)).toBe(66.7); // 66.65 → 66.7 (no float drift)
    expect(percent1(3, 3)).toBe(100);
    expect(percent1(0, 0)).toBeNull();
  });
  it("meanRounded", () => {
    expect(meanRounded([30, 45, 46])).toBe(40);
    expect(meanRounded([1, 2])).toBe(2);
    expect(meanRounded([])).toBeNull();
  });
});
