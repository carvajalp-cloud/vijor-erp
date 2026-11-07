import { describe, expect, it } from "vitest";

import { SUBPROCESSORS, SUBPROCESSORS_VERSION, hasPendingSubprocessors } from "./legal.js";

describe("subprocessors (Annex B d)", () => {
  it("every row says what the service is and what it is for", () => {
    expect(SUBPROCESSORS_VERSION).toBe("2026-11-A1");
    expect(SUBPROCESSORS.length).toBe(5);
    for (const s of SUBPROCESSORS) {
      expect(s.service.length).toBeGreaterThan(0);
      expect(s.purpose.length).toBeGreaterThan(0);
    }
  });
  it("is pending while a provider or a country is not named", () => {
    expect(hasPendingSubprocessors()).toBe(true);
    const filled = SUBPROCESSORS.map((s) => ({ ...s, provider: s.provider ?? "Proveedor S.A.", country: s.country ?? "Panamá" }));
    expect(hasPendingSubprocessors(filled)).toBe(false);
    expect(hasPendingSubprocessors([{ ...filled[0]!, country: null }])).toBe(true);
  });
});
