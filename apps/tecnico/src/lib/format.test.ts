import { describe, expect, it } from "vitest";

import { formatDateTime, formatTime, mapLink, panamaDay, telLink, waLink } from "./format";

describe("Panamá days (UTC-5 all year)", () => {
  it("splits days at 05:00 UTC", () => {
    expect(panamaDay("2026-11-09T04:59:59.000Z")).toBe("2026-11-08");
    expect(panamaDay("2026-11-09T05:00:00.000Z")).toBe("2026-11-09");
    expect(panamaDay(new Date("2026-12-31T23:30:00-05:00"))).toBe("2026-12-31");
  });

  it("returns an empty day for an invalid date", () => {
    expect(panamaDay("not a date")).toBe("");
  });

  it("formats clock times in Panamá time, not the server's zone", () => {
    expect(formatTime("2026-11-09T14:00:00.000Z")).toMatch(/^9:00/);
    expect(formatDateTime("2026-11-09T14:00:00.000Z")).toMatch(/9:00/);
    expect(formatTime("x")).toBe("x");
  });
});

describe("links", () => {
  it("builds WhatsApp links with the 507 rule (N24)", () => {
    expect(waLink("6112-4242")).toBe("https://wa.me/50761124242");
    expect(waLink("+507 6112 4242")).toBe("https://wa.me/50761124242");
    expect(waLink("223-4567")).toBe("https://wa.me/5072234567");
    expect(waLink("12")).toBeNull();
  });

  it("builds tel: and map links", () => {
    expect(telLink("+507 6112-4242")).toBe("tel:+50761124242");
    expect(mapLink("TEST E2E Calle 50, San Francisco")).toBe("https://maps.google.com/?q=TEST%20E2E%20Calle%2050%2C%20San%20Francisco");
  });
});
