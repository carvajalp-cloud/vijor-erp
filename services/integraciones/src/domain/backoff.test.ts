import { describe, expect, it } from "vitest";

import { classifyHttp, deliveryDue, nextPushAttempt } from "./backoff.js";

const NOW = new Date("2026-11-10T15:00:00Z");
const plusMin = (m: number) => new Date(NOW.getTime() + m * 60_000);

describe("nextPushAttempt (CONTRACT §6.5)", () => {
  it.each([
    [0, 1],
    [1, 1],
    [2, 2],
    [3, 5],
    [4, 10],
    [5, 30],
    [6, 60],
    [20, 60],
  ])("transitorio after attempt %i → +%i min", (attempts, minutes) => {
    expect(nextPushAttempt(attempts, NOW, "transitorio")).toEqual(plusMin(minutes));
  });

  it("permanente → +60 min always", () => {
    expect(nextPushAttempt(1, NOW, "permanente")).toEqual(plusMin(60));
    expect(nextPushAttempt(9, NOW, "permanente")).toEqual(plusMin(60));
  });
});

describe("deliveryDue (§6.5)", () => {
  const received = new Date(NOW.getTime() - 60 * 60_000);
  it("every minute for the first 10 attempts, then every 10 minutes", () => {
    expect(deliveryDue(received, 1, NOW, 24)).toEqual({ retryAt: plusMin(1) });
    expect(deliveryDue(received, 9, NOW, 24)).toEqual({ retryAt: plusMin(1) });
    expect(deliveryDue(received, 10, NOW, 24)).toEqual({ retryAt: plusMin(10) });
  });
  it("gives up after retryHours", () => {
    expect(deliveryDue(new Date(NOW.getTime() - 24 * 3_600_000), 50, NOW, 24)).toBe("descartar");
    expect(deliveryDue(new Date(NOW.getTime() - 23 * 3_600_000), 50, NOW, 24)).toEqual({ retryAt: plusMin(10) });
  });
});

describe("classifyHttp (§6.5)", () => {
  it.each([
    [200, "ok"],
    [204, "ok"],
    [408, "transitorio"],
    [425, "transitorio"],
    [429, "transitorio"],
    [500, "transitorio"],
    [503, "transitorio"],
    ["timeout" as const, "transitorio"],
    ["red" as const, "transitorio"],
    [400, "permanente"],
    [401, "permanente"],
    [404, "permanente"],
    [302, "permanente"],
  ])("%s → %s", (status, outcome) => {
    expect(classifyHttp(status)).toBe(outcome);
  });
});
