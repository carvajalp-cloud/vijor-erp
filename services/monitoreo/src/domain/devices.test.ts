import { describe, expect, it } from "vitest";

import { type AgentForCount, countDevices, payloadHash } from "./devices.js";
import { periodEnd } from "./time.js";

const DAY = 24 * 60 * 60 * 1000;
const windowEnd = periodEnd("2026-10"); // 2026-11-01T05:00Z
const agent = (agentId: string, over: Partial<AgentForCount> = {}): AgentForCount => ({
  agentId,
  rmmAgentId: `rmm-${agentId}`,
  hostname: `PC-${agentId}`,
  firstSeenAt: new Date("2026-09-01T12:00:00Z"),
  lastSeenAt: new Date("2026-10-30T12:00:00Z"),
  countedForBilling: true,
  retiredAt: null,
  ...over,
});

describe("countDevices", () => {
  it("counts an agent seen exactly activeDays before windowEnd, not one 1 ms older", () => {
    const edge = agent("a", { lastSeenAt: new Date(windowEnd.getTime() - 30 * DAY) });
    const older = agent("b", { lastSeenAt: new Date(windowEnd.getTime() - 30 * DAY - 1) });
    const r = countDevices([edge, older], windowEnd, 30);
    expect(r.count).toBe(1);
    expect(r.agents.map((a) => a.agentId)).toEqual(["a"]);
  });

  it("excludes retired, never-seen, not-billable and first-seen-after-windowEnd agents", () => {
    const agents = [
      agent("ok"),
      agent("retired", { retiredAt: new Date(windowEnd.getTime() - DAY) }),
      agent("retired-at-end", { retiredAt: windowEnd }),
      agent("never-seen", { lastSeenAt: null }),
      agent("server", { countedForBilling: false }),
      agent("new", { firstSeenAt: new Date(windowEnd.getTime() + 1) }),
      agent("new-at-end", { firstSeenAt: windowEnd }),
    ];
    const r = countDevices(agents, windowEnd, 30);
    expect(r).toEqual({ count: 1, agents: [agents[0]] });
  });

  it("judges retirement at windowEnd, so a later retirement keeps a past month stable", () => {
    const r = countDevices(
      [agent("later", { retiredAt: new Date(windowEnd.getTime() + 5 * DAY) })],
      windowEnd,
      30,
    );
    expect(r.count).toBe(1);
  });

  it("returns the counted agents sorted by hostname, then id, without touching the input", () => {
    const input = [
      agent("3", { hostname: "PC-ZETA" }),
      agent("2", { hostname: "PC-ALFA" }),
      agent("1", { hostname: "PC-ALFA" }),
      agent("4", { hostname: "PC-ZETA", lastSeenAt: null }),
    ];
    const r = countDevices(input, windowEnd, 30);
    expect(r.agents.map((a) => a.agentId)).toEqual(["1", "2", "3"]);
    expect(input.map((a) => a.agentId)).toEqual(["3", "2", "1", "4"]);
    expect(countDevices([agent("x"), agent("x")], windowEnd, 30).count).toBe(2);
    expect(countDevices([], windowEnd, 30)).toEqual({ count: 0, agents: [] });
  });
});

describe("payloadHash", () => {
  it("is a sha256 of the count and the sorted ids", () => {
    const h = payloadHash(3, ["c", "a", "b"]);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(payloadHash(3, ["a", "b", "c"])).toBe(h);
  });

  it("changes when the count or the ids change and never sorts the input in place", () => {
    const ids = ["b", "a"];
    const h = payloadHash(2, ids);
    expect(ids).toEqual(["b", "a"]);
    expect(payloadHash(3, ids)).not.toBe(h);
    expect(payloadHash(2, ["a", "c"])).not.toBe(h);
    expect(payloadHash(0, [])).not.toBe(payloadHash(1, []));
  });
});
