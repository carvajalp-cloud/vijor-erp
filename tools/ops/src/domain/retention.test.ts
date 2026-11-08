import { describe, expect, it } from "vitest";

import { panamaBuckets, planRetention, type RetentionPolicy, type SetRef } from "./retention.js";
import { setIdOf } from "./schedule.js";

const DAY = 86_400_000;
const P = (daily: number, weekly: number, monthly: number, yearly = 0): RetentionPolicy => ({ daily, weekly, monthly, yearly });
const NOW = new Date("2026-11-10T08:00:00Z");

/** Complete daily sets at 07:00Z from `first` to `last` (inclusive). */
function daily(first: string, last: string): SetRef[] {
  const out: SetRef[] = [];
  for (let t = Date.parse(`${first}T07:00:00Z`); t <= Date.parse(`${last}T07:00:00Z`); t += DAY) out.push({ id: setIdOf(new Date(t)), complete: true });
  return out;
}
const id = (date: string): string => `${date}T0700Z`;
const T7_KEEP = [
  "2025-12-31",
  "2026-01-31",
  "2026-02-28",
  "2026-03-31",
  "2026-04-30",
  "2026-05-31",
  "2026-06-30",
  "2026-07-31",
  "2026-08-31",
  "2026-09-30",
  "2026-10-25",
  "2026-10-31",
  "2026-11-01",
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
  "2026-11-07",
  "2026-11-08",
  "2026-11-09",
  "2026-11-10",
].map(id);

describe("planRetention (CONTRACT §13.1.1)", () => {
  it("T-RET1 nothing to plan", () => {
    expect(planRetention([], P(7, 4, 12), NOW)).toEqual({ keep: [], delete: [], reasons: {} });
  });
  it("T-RET2 the newest complete set is always kept", () => {
    const plan = planRetention([{ id: id("2026-11-09"), complete: true }], P(0, 0, 0), NOW);
    expect(plan.keep).toEqual([id("2026-11-09")]);
    expect(plan.reasons[id("2026-11-09")]).toBe("newest");
  });
  it("T-RET3 seven daily buckets", () => {
    const plan = planRetention(daily("2026-11-01", "2026-11-10"), P(7, 0, 0), NOW);
    expect(plan.keep).toEqual(daily("2026-11-04", "2026-11-10").map((s) => s.id));
    expect(plan.delete).toEqual([id("2026-11-01"), id("2026-11-02"), id("2026-11-03")]);
    expect(plan.reasons[id("2026-11-10")]).toBe("newest");
    expect(plan.reasons[id("2026-11-04")]).toBe("daily");
    expect(plan.reasons[id("2026-11-01")]).toBe("expired");
  });
  it("T-RET4 two sets in one Panamá day keep the newer", () => {
    const sets = ["2026-11-05T0700Z", "2026-11-05T2300Z", "2026-11-06T0700Z"].map((x) => ({ id: x, complete: true }));
    const plan = planRetention(sets, P(2, 0, 0), NOW);
    expect(plan.keep).toEqual(["2026-11-05T2300Z", "2026-11-06T0700Z"]);
    expect(plan.delete).toEqual(["2026-11-05T0700Z"]);
  });
  it("T-RET5 buckets use the Panamá date, not the UTC date", () => {
    const sets = ["2026-11-06T0300Z", "2026-11-05T0700Z"].map((x) => ({ id: x, complete: true }));
    const plan = planRetention(sets, P(1, 0, 0), new Date("2026-11-06T04:00:00Z"));
    expect(plan.keep).toEqual(["2026-11-06T0300Z"]);
    expect(plan.delete).toEqual(["2026-11-05T0700Z"]);
  });
  it("T-RET6 daily + weekly", () => {
    const plan = planRetention(daily("2026-10-02", "2026-11-10"), P(7, 4, 0), NOW);
    expect(plan.keep).toEqual([id("2026-10-25"), id("2026-11-01"), ...daily("2026-11-04", "2026-11-10").map((s) => s.id)]);
    expect(plan.delete).toHaveLength(31);
    expect(plan.reasons[id("2026-11-01")]).toBe("weekly");
    expect(plan.reasons[id("2026-10-25")]).toBe("weekly");
  });
  it("T-RET7 400 days with 7/4/12 keep exactly 20", () => {
    const sets = daily("2025-10-07", "2026-11-10");
    expect(sets).toHaveLength(400);
    const plan = planRetention(sets, P(7, 4, 12), NOW);
    expect(plan.keep).toEqual(T7_KEEP);
    expect(plan.keep).toHaveLength(20);
    expect(plan.delete).toHaveLength(380);
    expect(plan.reasons[id("2025-12-31")]).toBe("monthly");
  });
  it("T-RET8 a recent incomplete set is kept", () => {
    const sets = [
      { id: id("2026-11-09"), complete: true },
      { id: id("2026-11-10"), complete: false },
    ];
    const plan = planRetention(sets, P(7, 4, 12), new Date("2026-11-10T17:00:00Z"));
    expect(plan.keep).toEqual([id("2026-11-09"), id("2026-11-10")]);
    expect(plan.reasons[id("2026-11-10")]).toBe("incomplete_recent");
  });
  it("T-RET9 a stale incomplete set is deleted", () => {
    const sets = [
      { id: id("2026-11-09"), complete: true },
      { id: id("2026-11-10"), complete: false },
    ];
    const plan = planRetention(sets, P(7, 4, 12), new Date("2026-11-12T08:00:00Z"));
    expect(plan.delete).toEqual([id("2026-11-10")]);
    expect(plan.reasons[id("2026-11-10")]).toBe("incomplete_stale");
  });
  it("T-RET10 only stale incomplete sets", () => {
    const sets = daily("2026-11-01", "2026-11-03").map((s) => ({ ...s, complete: false }));
    const plan = planRetention(sets, P(7, 4, 12), NOW);
    expect(plan.keep).toEqual([]);
    expect(plan.delete).toEqual(sets.map((s) => s.id));
  });
  it("T-RET11 input order is irrelevant", () => {
    const sets = daily("2026-10-02", "2026-11-10");
    const shuffled = sets.map((s, i) => ({ s, k: (i * 7919) % 41 })).sort((a, b) => a.k - b.k).map((x) => x.s);
    expect(planRetention(shuffled, P(7, 4, 0), NOW)).toEqual(planRetention(sets, P(7, 4, 0), NOW));
  });
  it("T-RET12 invalid id throws", () => {
    expect(() => planRetention([{ id: "2026-13-01T0700Z", complete: true }], P(7, 4, 12), NOW)).toThrow("invalid set id: 2026-13-01T0700Z");
  });
  it("T-RET13 yearly tier keeps exactly 21", () => {
    const sets = daily("2024-09-02", "2026-11-10");
    expect(sets).toHaveLength(800);
    const plan = planRetention(sets, P(7, 4, 12, 5), NOW);
    expect(plan.keep).toEqual([id("2024-12-31"), ...T7_KEEP]);
    expect(plan.keep).toHaveLength(21);
    expect(plan.delete).toHaveLength(779);
    expect(plan.reasons[id("2024-12-31")]).toBe("yearly");
  });
  it("T-RET14 yearly 0 drops the 2024 set", () => {
    const plan = planRetention(daily("2024-09-02", "2026-11-10"), P(7, 4, 12, 0), NOW);
    expect(plan.keep).toEqual(T7_KEEP);
    expect(plan.reasons[id("2024-12-31")]).toBe("expired");
  });
  it("rejects a negative policy and merges duplicate ids", () => {
    expect(() => planRetention([], P(-1, 0, 0), NOW)).toThrow(RangeError);
    const plan = planRetention(
      [
        { id: id("2026-11-09"), complete: false },
        { id: id("2026-11-09"), complete: true },
      ],
      P(1, 0, 0),
      NOW,
    );
    expect(plan.keep).toEqual([id("2026-11-09")]);
  });
  it("ISO weeks run Monday to Sunday on the Panamá calendar", () => {
    expect(panamaBuckets(new Date("2026-11-01T07:00:00Z")).weekly).toBe("2026-W44");
    expect(panamaBuckets(new Date("2026-11-02T07:00:00Z")).weekly).toBe("2026-W45");
    expect(panamaBuckets(new Date("2027-01-01T07:00:00Z")).weekly).toBe("2026-W53");
    expect(panamaBuckets(new Date("2025-12-29T07:00:00Z")).weekly).toBe("2026-W01");
    expect(panamaBuckets(new Date("2027-01-01T03:00:00Z"))).toEqual({ daily: "2026-12-31", weekly: "2026-W53", monthly: "2026-12", yearly: "2026" });
  });
});
