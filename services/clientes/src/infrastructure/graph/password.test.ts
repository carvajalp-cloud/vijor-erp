import { describe, expect, it } from "vitest";

import { passwordAcceptable } from "../../domain/m365.js";

import { generateM365Password, M365_PASSWORD_LENGTH } from "./password.js";

describe("generateM365Password (D11)", () => {
  it("1 000 draws: every one passes passwordAcceptable, has the default length, no whitespace, and they differ", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      const p = generateM365Password();
      expect(passwordAcceptable(p)).toBe(true);
      expect(p).toHaveLength(M365_PASSWORD_LENGTH);
      expect(p).not.toMatch(/\s/);
      seen.add(p);
    }
    expect(seen.size).toBe(1000);
  });

  it("honours a custom length inside 12..64 and refuses anything else", () => {
    expect(generateM365Password(12)).toHaveLength(12);
    expect(generateM365Password(64)).toHaveLength(64);
    expect(() => generateM365Password(11)).toThrow();
    expect(() => generateM365Password(65)).toThrow();
  });
});
