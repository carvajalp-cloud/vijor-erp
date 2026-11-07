import { describe, expect, it } from "vitest";

import { prorate, servedDays } from "./proration.js";

const at = (s: string) => new Date(s);

describe("servedDays (§5.3)", () => {
  it("first month from the start day", () => {
    expect(servedDays("2026-11", at("2026-11-07T15:00Z"), null)).toBe(24);
  });
  it("last month up to an exclusive end at 00:00 Panamá", () => {
    expect(servedDays("2027-02", at("2026-11-07T15:00Z"), at("2027-02-21T05:00Z"))).toBe(20);
  });
  it("the cancellation day counts", () => {
    expect(servedDays("2026-11", at("2026-10-01T05:00Z"), at("2026-11-07T15:00Z"))).toBe(7);
  });
  it("one hour of the last day is a served day", () => {
    expect(servedDays("2026-12", at("2026-12-31T23:00Z"), null)).toBe(1);
  });
  it("nothing served before the start or after the end", () => {
    expect(servedDays("2026-11", at("2026-12-02T05:00Z"), null)).toBe(0);
    expect(servedDays("2026-12", at("2026-10-01T05:00Z"), at("2026-11-15T05:00Z"))).toBe(0);
  });
  it("a whole month", () => {
    expect(servedDays("2026-12", at("2026-10-01T05:00Z"), null)).toBe(31);
  });
});

describe("prorate (§5.3)", () => {
  it("24 of 30", () => {
    expect(prorate("375.00", 24, 30)).toBe("300.00");
    expect(prorate("79.00", 24, 30)).toBe("63.20");
    expect(prorate("40.00", 24, 30)).toBe("32.00");
  });
  it("20 of 28", () => {
    expect(prorate("375.00", 20, 28)).toBe("267.86");
    expect(prorate("40.00", 20, 28)).toBe("28.57");
  });
  it("1 of 31 and a full month", () => {
    expect(prorate("20.00", 1, 31)).toBe("0.65");
    expect(prorate("150.00", 30, 30)).toBe("150.00");
    expect(prorate("150.00", 0, 30)).toBe("0.00");
  });
  it("rejects impossible inputs", () => {
    expect(() => prorate("1.00", 31, 30)).toThrow(RangeError);
    expect(() => prorate("1.00", -1, 30)).toThrow(RangeError);
    expect(() => prorate("1.00", 1, 0)).toThrow(RangeError);
    expect(() => prorate("1.00", 1.5, 30)).toThrow(RangeError);
  });
});
