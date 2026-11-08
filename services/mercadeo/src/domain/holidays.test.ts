import { describe, expect, it } from "vitest";

import { PANAMA_HOLIDAYS, PA_HOLIDAYS, isHolidayPa } from "./holidays.js";

describe("holidays (copy of mesa's holidays-pa.ts)", () => {
  it("contains the November 'mes de la patria' days of 2026", () => {
    for (const day of ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-10", "2026-11-28"]) expect(isHolidayPa(day)).toBe(true);
    expect(isHolidayPa("2026-11-09")).toBe(false);
  });
  it("has unique ISO dates and a name for each", () => {
    expect(PA_HOLIDAYS.size).toBe(PANAMA_HOLIDAYS.length);
    for (const h of PANAMA_HOLIDAYS) {
      expect(h.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(h.name.length).toBeGreaterThan(3);
    }
  });
});
