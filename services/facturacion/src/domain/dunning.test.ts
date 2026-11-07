import { describe, expect, it } from "vitest";

import { canReactivate, CHARGE_RETRY_DAYS, day15Kind, dueAtFor, dunningSchedule, nextChargeAt, noticeComplete, overdueDays, pendingExpired, suspensionDue } from "./dunning.js";
import { dateLabel, dueDateOf } from "./time.js";

const at = (s: string) => new Date(s);
const iso = (x: Date | null) => (x === null ? null : x.toISOString());

describe("nextChargeAt (§5.9)", () => {
  it("09:00 Panamá on day +1, +3, +7, then null", () => {
    expect(CHARGE_RETRY_DAYS).toEqual([1, 3, 7]);
    const first = at("2027-01-01T12:35Z");
    expect(iso(nextChargeAt(first, 1))).toBe("2027-01-02T14:00:00.000Z");
    expect(iso(nextChargeAt(first, 2))).toBe("2027-01-04T14:00:00.000Z");
    expect(iso(nextChargeAt(first, 3))).toBe("2027-01-08T14:00:00.000Z");
    expect(nextChargeAt(first, 4)).toBeNull();
    expect(nextChargeAt(first, 0)).toBeNull();
  });
});

describe("dueAtFor", () => {
  it("00:00 Panamá of issue date + days + 1", () => {
    expect(dueAtFor(at("2027-01-01T12:30Z"), 5).toISOString()).toBe("2027-01-07T05:00:00.000Z");
    expect(dueAtFor(at("2026-11-07T15:05Z"), 5).toISOString()).toBe("2026-11-13T05:00:00.000Z");
  });
});

describe("dunningSchedule", () => {
  it("3 / 7 / 15 / 18 days after the due date shown, at 09:00", () => {
    expect(dunningSchedule(at("2027-01-07T05:00Z"), 18).map((s) => [s.step, s.at.toISOString()])).toEqual([
      ["recordatorio_3", "2027-01-09T14:00:00.000Z"],
      ["recordatorio_7", "2027-01-13T14:00:00.000Z"],
      ["aviso_15", "2027-01-21T14:00:00.000Z"],
      ["suspension", "2027-01-24T14:00:00.000Z"],
    ]);
  });
});

describe("overdueDays", () => {
  it("Panamá date difference, never negative", () => {
    expect(overdueDays(at("2027-01-07T05:00Z"), at("2027-01-09T15:00Z"))).toBe(3);
    expect(overdueDays(at("2027-01-07T05:00Z"), at("2027-01-07T04:00Z"))).toBe(0);
    expect(overdueDays(at("2027-01-07T05:00Z"), at("2027-01-01T04:00Z"))).toBe(0);
  });
  it("H8 convention: due 6 Jan shown, 3 days on 9 Jan", () => {
    const dueAt = at("2027-01-07T05:00Z");
    expect(dateLabel(dueDateOf(dueAt))).toBe("6 de enero de 2027");
    expect(overdueDays(dueAt, at("2027-01-09T15:00Z"))).toBe(3);
  });
});

describe("suspensionDue (§5.9, H7, M7)", () => {
  const base = {
    balance: "10.00",
    dueAt: at("2027-01-07T05:00Z"),
    now: at("2027-01-24T14:00Z"),
    suspendDay: 18,
    noticeSentAt: at("2027-01-21T14:01Z") as Date | null,
    minNoticeHours: 48,
    accountSuspended: false,
    paused: false,
    serviceInForce: true,
  };
  it("due when every condition holds", () => {
    expect(suspensionDue(base)).toBe(true);
  });
  it.each([
    ["no notice sent", { noticeSentAt: null }],
    ["notice too recent", { noticeSentAt: at("2027-01-23T10:00Z") }],
    ["balance 0.00", { balance: "0.00" }],
    ["already suspended", { accountSuspended: true }],
    ["paused", { paused: true }],
    ["before 09:00 of day 18", { now: at("2027-01-24T13:59Z") }],
    ["no service in force", { serviceInForce: false }],
  ])("not due: %s", (_name, patch) => {
    expect(suspensionDue({ ...base, ...patch })).toBe(false);
  });
});

describe("day15Kind / noticeComplete / pendingExpired", () => {
  it("day15Kind", () => {
    expect(day15Kind(true)).toBe("aviso_suspension");
    expect(day15Kind(false)).toBe("recordatorio_sin_servicio");
  });
  it("noticeComplete needs both channels", () => {
    expect(noticeComplete({ whatsapp: "2027-01-21T14:00:00Z" })).toBe(false);
    expect(noticeComplete({ whatsapp: "2027-01-21T14:00:00Z", email: "2027-01-21T14:01:00Z" })).toBe(true);
    expect(noticeComplete({})).toBe(false);
    expect(noticeComplete({ whatsapp: null, email: "x" })).toBe(false);
    expect(noticeComplete({ whatsapp: "x", email: null })).toBe(false);
  });
  it("pendingExpired at the timeout", () => {
    const t = at("2027-01-01T12:00Z");
    expect(pendingExpired(t, new Date(t.getTime() + 23 * 3600_000 + 59 * 60_000), 24)).toBe(false);
    expect(pendingExpired(t, new Date(t.getTime() + 24 * 3600_000), 24)).toBe(true);
  });
});

describe("canReactivate (M10)", () => {
  const now = at("2027-01-23T15:00Z");
  const overdue16 = at("2027-01-08T05:00Z"); // shown due 7 Jan
  const overdue10 = at("2027-01-14T05:00Z"); // shown due 13 Jan
  const overdue40 = at("2026-12-15T05:00Z"); // shown due 14 Dec
  it("the fixtures are 16, 10 and 40 days overdue", () => {
    expect([overdueDays(overdue16, now), overdueDays(overdue10, now), overdueDays(overdue40, now)]).toEqual([16, 10, 40]);
  });
  it("table", () => {
    expect(canReactivate([], now)).toBe(true);
    expect(canReactivate([{ balance: "5.00", dueAt: overdue16, paused: false }], now)).toBe(false);
    expect(canReactivate([{ balance: "5.00", dueAt: overdue10, paused: false }], now)).toBe(true);
    expect(canReactivate([{ balance: "0.00", dueAt: overdue40, paused: false }], now)).toBe(true);
    expect(canReactivate([{ balance: "5.00", dueAt: overdue16, paused: true }], now)).toBe(true);
  });
  it("custom threshold", () => {
    expect(canReactivate([{ balance: "5.00", dueAt: overdue10, paused: false }], now, 10)).toBe(false);
  });
});
