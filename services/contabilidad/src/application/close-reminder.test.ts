import { describe, expect, it } from "vitest";

import { previousPeriod } from "./close-reminder.service.js";

describe("Plan B period-close reminder", () => {
  it("the month before, in Panamá time", () => {
    expect(previousPeriod(new Date("2027-01-05T15:00:00Z"))).toBe("2026-12");
    expect(previousPeriod(new Date("2027-03-01T03:00:00Z"))).toBe("2027-01");
    expect(previousPeriod(new Date("2027-03-01T06:00:00Z"))).toBe("2027-02");
  });
});
