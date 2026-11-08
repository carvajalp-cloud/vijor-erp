import { describe, expect, it } from "vitest";

import { entryNumber } from "./numbering.js";

describe("T-N entryNumber", () => {
  it("6 digits, grows beyond", () => {
    expect(entryNumber(2026, 1)).toBe("AS-2026-000001");
    expect(entryNumber(2026, 999999)).toBe("AS-2026-999999");
    expect(entryNumber(2026, 1234567)).toBe("AS-2026-1234567");
  });
  it("rejects invalid input", () => {
    expect(() => entryNumber(2026, 0)).toThrow(RangeError);
    expect(() => entryNumber(2026, 1.5)).toThrow(RangeError);
    expect(() => entryNumber(26, 1)).toThrow(RangeError);
  });
});
