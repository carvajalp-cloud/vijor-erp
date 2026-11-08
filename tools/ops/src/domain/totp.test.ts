import { describe, expect, it } from "vitest";

import { base32Decode, secondsToNextPeriod, totp } from "./totp.js";

// RFC 6238 Appendix B, SHA-1, secret = ASCII "12345678901234567890".
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const VECTORS: [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];
const at = (s: number): Date => new Date(s * 1000);

describe("totp (CONTRACT §13.1.12)", () => {
  VECTORS.forEach(([t, code], i) => {
    it(`T-TOTP${i + 1} 8 digits at T=${t}`, () => {
      expect(totp(SECRET, at(t), { digits: 8 })).toBe(code);
    });
  });
  VECTORS.forEach(([t, code], i) => {
    it(`T-TOTP${i + 7} 6 digits at T=${t}`, () => {
      expect(totp(SECRET, at(t))).toBe(code.slice(2));
      expect(totp(SECRET, at(t), { digits: 6, period: 30 })).toBe(code.slice(2));
    });
  });
  it("T-TOTP13 base32 with spaces, lowercase and padding", () => {
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq").toString("ascii")).toBe("12345678901234567890");
    expect(base32Decode("MZXW6===").toString("ascii")).toBe("foo");
    expect(totp("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", at(59), { digits: 8 })).toBe("94287082");
  });
  it("rejects bad input", () => {
    expect(() => base32Decode("ABC1")).toThrow("invalid base32");
    expect(() => totp(SECRET, at(59), { digits: 7 as 6 })).toThrow(RangeError);
    expect(() => totp(SECRET, at(59), { period: 0 })).toThrow(RangeError);
    expect(() => totp(SECRET, new Date(-60_000))).toThrow(RangeError);
  });
  it("waits for the next period (critique M16)", () => {
    expect(secondsToNextPeriod(at(59))).toBe(2);
    expect(secondsToNextPeriod(at(60))).toBe(31);
  });
});
