import { describe, expect, it } from "vitest";

import { billingContractAt, countedFromUsage, shouldPublishUserCount, userCountOutcome } from "./user-count.js";

describe("countedFromUsage (Phase 8, CONTRACT §6.9, critique B1: the device count is billed)", () => {
  it.each([
    { usersCounted: 30, devicesCounted: 12, servers: 2, plan: 10, counted: 12, billed: 12, exceeds: true },
    { usersCounted: 5, devicesCounted: 8, servers: 0, plan: 10, counted: 8, billed: 10, exceeds: false },
    { usersCounted: 0, devicesCounted: 0, servers: 4, plan: 10, counted: 0, billed: 10, exceeds: false },
  ])(
    "users $usersCounted, devices $devicesCounted, servers $servers, plan $plan → counted $counted, billed $billed",
    ({ usersCounted, devicesCounted, servers, plan, counted, billed, exceeds }) => {
      const c = countedFromUsage({ usersCounted, devicesCounted, servers });
      expect(c).toBe(counted);
      expect(userCountOutcome(plan, c)).toEqual({ billed, exceeds });
    },
  );

  it("revision 2 with a lower count back to the plan publishes; the same count with revision 2 publishes nothing", () => {
    // revision is not an input of the rules: only the counted value of the period matters
    expect(shouldPublishUserCount(10, countedFromUsage({ usersCounted: 30, devicesCounted: 9, servers: 1 }), 12)).toBe(true);
    expect(shouldPublishUserCount(10, countedFromUsage({ usersCounted: 31, devicesCounted: 12, servers: 3 }), 12)).toBe(false);
  });
});

describe("userCountOutcome (CONTRACT §6.8, REQ-14)", () => {
  it.each([
    { users: 15, counted: 3, billed: 15, exceeds: false },
    { users: 15, counted: 20, billed: 20, exceeds: true },
    { users: 15, counted: 15, billed: 15, exceeds: false },
    { users: 0, counted: 2, billed: 2, exceeds: true },
  ])("$users contracted, $counted counted → billed $billed, exceeds $exceeds", ({ users, counted, billed, exceeds }) => {
    expect(userCountOutcome(users, counted)).toEqual({ billed, exceeds });
  });
});

describe("shouldPublishUserCount (idempotent per period)", () => {
  it("the first record of a period publishes only when the count exceeds the contract", () => {
    expect(shouldPublishUserCount(15, 20, null)).toBe(true);
    expect(shouldPublishUserCount(15, 3, null)).toBe(false);
    expect(shouldPublishUserCount(15, 15, null)).toBe(false);
  });

  it("a later record publishes only when the counted value changed and the new or the previous count exceeds", () => {
    expect(shouldPublishUserCount(15, 20, 3)).toBe(true);
    expect(shouldPublishUserCount(15, 20, 20)).toBe(false);
    expect(shouldPublishUserCount(15, 21, 20)).toBe(true);
    expect(shouldPublishUserCount(15, 12, 20)).toBe(true); // Phase 4: back under the contract publishes, billing drops the stale count
    expect(shouldPublishUserCount(15, 12, 13)).toBe(false); // both under the contract: nothing to bill either way
  });

  it.each([
    { users: 17, counted: 20, previous: null, publish: true },
    { users: 17, counted: 16, previous: null, publish: false },
    { users: 17, counted: 16, previous: 20, publish: true },
    { users: 17, counted: 20, previous: 20, publish: false },
    { users: 17, counted: 15, previous: 16, publish: false },
    { users: 17, counted: 17, previous: 20, publish: true },
  ])("CONTRACT §7.2.5: ($users, $counted, $previous) → $publish", ({ users, counted, previous, publish }) => {
    expect(shouldPublishUserCount(users, counted, previous)).toBe(publish);
  });
});

describe("billingContractAt", () => {
  const at = new Date("2026-11-07T15:00:00.000Z");
  const DAY = 86_400_000;
  const base = {
    id: "a",
    kind: "soporte",
    status: "activo",
    startAt: new Date(at.getTime() - 30 * DAY),
    effectiveEndAt: null as Date | null,
    createdAt: new Date(at.getTime() - 30 * DAY),
  };

  it("picks the newest support contract active at the instant", () => {
    const older = { ...base, id: "older" };
    const newer = { ...base, id: "newer", startAt: new Date(at.getTime() - 2 * DAY) };
    expect(billingContractAt([older, newer], at)?.id).toBe("newer");
    expect(billingContractAt([newer, older], at)?.id).toBe("newer");
  });

  it("breaks a tie on the start with the newest row", () => {
    const first = { ...base, id: "first" };
    const second = { ...base, id: "second", createdAt: new Date(at.getTime() - DAY) };
    expect(billingContractAt([first, second], at)?.id).toBe("second");
  });

  it("ignores internet, cancelled, future and ended contracts; renewed and expiring ones count", () => {
    const internet = { ...base, id: "internet", kind: "internet" };
    const cancelled = { ...base, id: "cancelled", status: "cancelado", effectiveEndAt: new Date(at.getTime() + 90 * DAY) };
    const future = { ...base, id: "future", startAt: new Date(at.getTime() + DAY) };
    const ended = { ...base, id: "ended", effectiveEndAt: new Date(at.getTime() - DAY) };
    expect(billingContractAt([internet, cancelled, future, ended], at)).toBeUndefined();
    expect(billingContractAt([], at)).toBeUndefined();
    expect(billingContractAt([internet, { ...base, id: "renewed", status: "renovado" }], at)?.id).toBe("renewed");
    expect(billingContractAt([{ ...base, id: "expiring", status: "por_vencer" }], at)?.id).toBe("expiring");
  });
});
