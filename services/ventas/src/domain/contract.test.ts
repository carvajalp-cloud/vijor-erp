import { describe, expect, it } from "vitest";

import { OTP_MAX_ATTEMPTS, formatNumber, generateOtp, hashOtp, normalizeRuc, termEnd, verifyOtp } from "./contract.js";

describe("numbering and term", () => {
  it("formats COT/CON numbers per year", () => {
    expect(formatNumber("COT", 2026, 7)).toBe("COT-2026-0007");
    expect(formatNumber("CON", 2027, 1234)).toBe("CON-2027-1234");
  });
  it("12-month term ends the same day a year later, clamped at month end", () => {
    expect(termEnd(new Date("2026-11-15T05:00:00Z")).toISOString()).toBe("2027-11-15T05:00:00.000Z");
    expect(termEnd(new Date("2028-02-29T05:00:00Z")).toISOString()).toBe("2029-02-28T05:00:00.000Z");
    expect(termEnd(new Date("2026-01-31T05:00:00Z"), 1).toISOString()).toBe("2026-02-28T05:00:00.000Z");
  });
});

describe("OTP policy", () => {
  const contractId = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2c";
  const now = new Date("2026-11-06T20:00:00Z");
  const fresh = (code: string) => ({ codeHash: hashOtp(code, contractId), expiresAt: new Date(now.getTime() + 60_000), attempts: 0, consumedAt: null });

  it("generates 6 digits", () => {
    for (let i = 0; i < 20; i++) expect(generateOtp()).toMatch(/^\d{6}$/);
  });
  it("accepts the right code once and refuses the wrong, expired or exhausted ones", () => {
    expect(verifyOtp(fresh("123456"), "123456", contractId, now)).toEqual({ ok: true });
    expect(verifyOtp(fresh("123456"), "654321", contractId, now)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyOtp({ ...fresh("123456"), expiresAt: now }, "123456", contractId, now)).toEqual({ ok: false, reason: "expired" });
    expect(verifyOtp({ ...fresh("123456"), attempts: OTP_MAX_ATTEMPTS }, "123456", contractId, now)).toEqual({ ok: false, reason: "too_many_attempts" });
    expect(verifyOtp({ ...fresh("123456"), consumedAt: now }, "123456", contractId, now)).toEqual({ ok: false, reason: "consumed" });
  });
  it("binds the hash to the contract", () => {
    expect(hashOtp("123456", contractId)).not.toBe(hashOtp("123456", "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2d"));
  });
});

describe("RUC", () => {
  it("normalises spacing and case only", () => {
    expect(normalizeRuc(" 155586305-2-2014 ")).toBe("155586305-2-2014");
    expect(normalizeRuc("8-123-456 ")).toBe("8-123-456");
  });
});
