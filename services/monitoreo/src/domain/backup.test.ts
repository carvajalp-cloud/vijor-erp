import { describe, expect, it } from "vitest";

import { isBackupFailing } from "./backup.js";

const now = new Date("2026-11-07T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("isBackupFailing (36 h)", () => {
  it("is healthy while the last good backup is at most 36 h old", () => {
    expect(isBackupFailing({ ok: true, lastOkAt: hoursAgo(1) }, now, 36)).toBe(false);
    expect(isBackupFailing({ ok: true, lastOkAt: hoursAgo(36) }, now, 36)).toBe(false);
  });

  it("fails when the last good backup is stale, missing or the last result was not ok", () => {
    expect(isBackupFailing({ ok: true, lastOkAt: hoursAgo(37) }, now, 36)).toBe(true);
    expect(isBackupFailing({ ok: true, lastOkAt: new Date(hoursAgo(36).getTime() - 1) }, now, 36)).toBe(true);
    expect(isBackupFailing({ ok: false, lastOkAt: hoursAgo(1) }, now, 36)).toBe(true);
    expect(isBackupFailing({ ok: true, lastOkAt: null }, now, 36)).toBe(true);
  });

  it("honours another maximum age", () => {
    expect(isBackupFailing({ ok: true, lastOkAt: hoursAgo(25) }, now, 24)).toBe(true);
    expect(isBackupFailing({ ok: true, lastOkAt: hoursAgo(23) }, now, 24)).toBe(false);
  });
});
