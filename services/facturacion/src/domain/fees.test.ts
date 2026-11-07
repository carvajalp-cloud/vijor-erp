import { describe, expect, it } from "vitest";

import { estimatedFee, itbmsWithheld, maxWithholding, type FeeConfig } from "./fees.js";

const CFG: FeeConfig = { cardPercent: "3.50", cardFixed: "0.50", cardItbmsWithholding: "0.50", yappyPercent: "1.00", yappyMin: "0.02", yappyCap: "10.70", achFixed: "0.00", itbmsRate: "0.07" };

describe("estimatedFee (§5.10, P21)", () => {
  it("yappy = clamp(amount × 1 % × 1.07, 0.02, 10.70)", () => {
    expect(estimatedFee("yappy", "484.18", CFG)).toBe("5.18");
    expect(estimatedFee("yappy", "1.00", CFG)).toBe("0.02");
    expect(estimatedFee("yappy", "2000.00", CFG)).toBe("10.70");
  });
  it("tarjeta = 3.5 % + 0.50", () => {
    expect(estimatedFee("tarjeta", "484.18", CFG)).toBe("17.45");
  });
  it("ach and manual", () => {
    expect(estimatedFee("ach", "484.18", CFG)).toBe("0.00");
    expect(estimatedFee("ach", "484.18", { ...CFG, achFixed: "0.35" })).toBe("0.35");
    expect(estimatedFee("manual", "484.18", CFG)).toBe("0.00");
  });
});

describe("itbmsWithheld / maxWithholding", () => {
  it("card acquirer withholds 50 % of the invoice ITBMS; other channels nothing", () => {
    expect(itbmsWithheld("tarjeta", "31.68", "0.50")).toBe("15.84");
    expect(itbmsWithheld("yappy", "31.68", "0.50")).toBe("0.00");
    expect(itbmsWithheld("ach", "31.68", "0.50")).toBe("0.00");
  });
  it("M15: a withholding agent may keep at most 50 % minus what was withheld", () => {
    expect(maxWithholding("31.68", "0.00")).toBe("15.84");
    expect(maxWithholding("31.68", "15.84")).toBe("0.00");
    expect(maxWithholding("31.68", "20.00")).toBe("0.00");
    expect(maxWithholding("25.35", "0.00")).toBe("12.68");
  });
});
