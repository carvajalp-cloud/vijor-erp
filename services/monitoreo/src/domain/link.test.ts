import { describe, expect, it } from "vitest";

import {
  type LinkCounters,
  type LinkStatus,
  type LinkThresholds,
  type ProbeOutcome,
  creditClaimDue,
  downtimeMinutes,
  nextLinkState,
  parseTarget,
  shouldReopen,
} from "./link.js";

const OK: ProbeOutcome = { kind: "ok", latencyMs: 12 };
const FAIL: ProbeOutcome = { kind: "fail", error: "ECONNREFUSED" };
const SKIP: ProbeOutcome = { kind: "skipped" };
const T32: LinkThresholds = { failureThreshold: 3, recoveryThreshold: 2 };
const c = (status: LinkStatus, failures: number, successes: number): LinkCounters => ({
  status,
  consecutiveFailures: failures,
  consecutiveSuccesses: successes,
});

interface Row {
  name: string;
  from: LinkCounters;
  outcome: ProbeOutcome;
  cfg: LinkThresholds;
  next: LinkCounters;
  transition: "down" | "up" | null;
  firstFailure: boolean;
}

// CONTRACT §6.7 table (status failures/successes), plus the firstFailure flag of each row.
const TABLE: Row[] = [
  {
    name: "unknown 0/0 ok → up 0/1",
    from: c("unknown", 0, 0),
    outcome: OK,
    cfg: T32,
    next: c("up", 0, 1),
    transition: null,
    firstFailure: false,
  },
  {
    name: "unknown 0/0 fail → unknown 1/0 (first failure)",
    from: c("unknown", 0, 0),
    outcome: FAIL,
    cfg: T32,
    next: c("unknown", 1, 0),
    transition: null,
    firstFailure: true,
  },
  {
    name: "unknown 2/0 fail → down 3/0",
    from: c("unknown", 2, 0),
    outcome: FAIL,
    cfg: T32,
    next: c("down", 3, 0),
    transition: "down",
    firstFailure: false,
  },
  {
    name: "up 0/5 fail → up 1/0 (first failure)",
    from: c("up", 0, 5),
    outcome: FAIL,
    cfg: T32,
    next: c("up", 1, 0),
    transition: null,
    firstFailure: true,
  },
  {
    name: "up 2/0 fail → down 3/0",
    from: c("up", 2, 0),
    outcome: FAIL,
    cfg: T32,
    next: c("down", 3, 0),
    transition: "down",
    firstFailure: false,
  },
  {
    name: "up 0/0 fail, threshold 1 → down 1/0",
    from: c("up", 0, 0),
    outcome: FAIL,
    cfg: { failureThreshold: 1, recoveryThreshold: 2 },
    next: c("down", 1, 0),
    transition: "down",
    firstFailure: true,
  },
  {
    name: "down 3/0 fail → down 4/0",
    from: c("down", 3, 0),
    outcome: FAIL,
    cfg: T32,
    next: c("down", 4, 0),
    transition: null,
    firstFailure: false,
  },
  {
    name: "down 3/0 ok → down 0/1",
    from: c("down", 3, 0),
    outcome: OK,
    cfg: T32,
    next: c("down", 0, 1),
    transition: null,
    firstFailure: false,
  },
  {
    name: "down 0/1 ok → up 0/2",
    from: c("down", 0, 1),
    outcome: OK,
    cfg: T32,
    next: c("up", 0, 2),
    transition: "up",
    firstFailure: false,
  },
  {
    name: "down 0/1 fail → down 1/0",
    from: c("down", 0, 1),
    outcome: FAIL,
    cfg: T32,
    next: c("down", 1, 0),
    transition: null,
    firstFailure: true,
  },
  {
    name: "down 3/0 ok, recovery 1 → up 0/1",
    from: c("down", 3, 0),
    outcome: OK,
    cfg: { failureThreshold: 3, recoveryThreshold: 1 },
    next: c("up", 0, 1),
    transition: "up",
    firstFailure: false,
  },
  {
    name: "up 0/3 ok → up 0/4",
    from: c("up", 0, 3),
    outcome: OK,
    cfg: T32,
    next: c("up", 0, 4),
    transition: null,
    firstFailure: false,
  },
  {
    name: "unknown 1/0 ok → up 0/1",
    from: c("unknown", 1, 0),
    outcome: OK,
    cfg: T32,
    next: c("up", 0, 1),
    transition: null,
    firstFailure: false,
  },
  {
    name: "up 1/0 fail → up 2/0",
    from: c("up", 1, 0),
    outcome: FAIL,
    cfg: T32,
    next: c("up", 2, 0),
    transition: null,
    firstFailure: false,
  },
];

describe("nextLinkState", () => {
  it.each(TABLE)("$name", (row) => {
    expect(nextLinkState(row.from, row.outcome, row.cfg)).toEqual({
      next: row.next,
      transition: row.transition,
      firstFailure: row.firstFailure,
    });
  });

  it.each([c("unknown", 0, 0), c("up", 1, 4), c("down", 3, 0), c("down", 0, 1)])(
    "skipped leaves %o unchanged",
    (from) => {
      const r = nextLinkState(from, SKIP, T32);
      expect(r).toEqual({ next: from, transition: null, firstFailure: false });
      expect(r.next).not.toBe(from);
    },
  );

  it("walks a whole outage: one down transition, one up transition", () => {
    let s = c("unknown", 0, 0);
    const transitions: (string | null)[] = [];
    for (const o of [OK, FAIL, FAIL, FAIL, FAIL, OK, OK, OK]) {
      const r = nextLinkState(s, o, T32);
      transitions.push(r.transition);
      s = r.next;
    }
    expect(transitions).toEqual([null, null, null, "down", null, null, "up", null]);
    expect(s).toEqual(c("up", 0, 3));
  });
});

describe("downtimeMinutes", () => {
  const t = new Date("2026-11-07T15:00:00.000Z");
  it("rounds up to whole minutes", () => {
    expect(downtimeMinutes(t, new Date(t.getTime() + (12 * 60 + 20) * 1000))).toBe(13);
    expect(downtimeMinutes(t, new Date(t.getTime() + 5 * 60_000))).toBe(5);
    expect(downtimeMinutes(t, new Date(t.getTime() + 1))).toBe(1);
  });
  it("is never negative", () => {
    expect(downtimeMinutes(t, t)).toBe(0);
    expect(downtimeMinutes(t, new Date(t.getTime() - 90_000))).toBe(0);
  });
});

describe("shouldReopen", () => {
  const now = new Date("2026-11-07T15:00:00.000Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  it("reopens inside the flap window only", () => {
    expect(shouldReopen(ago(29), now, 30)).toBe(true);
    expect(shouldReopen(ago(30), now, 30)).toBe(true);
    expect(shouldReopen(ago(31), now, 30)).toBe(false);
    expect(shouldReopen(null, now, 30)).toBe(false);
    expect(shouldReopen(ago(1), now, 0)).toBe(false);
  });
});

describe("parseTarget", () => {
  it("accepts http(s) URLs with default and explicit ports", () => {
    expect(parseTarget("http://127.0.0.1:9/", "http")).toEqual({
      ok: true,
      host: "127.0.0.1",
      port: 9,
      url: "http://127.0.0.1:9/",
    });
    expect(parseTarget(" https://dns.google ", "http")).toEqual({
      ok: true,
      host: "dns.google",
      port: 443,
      url: "https://dns.google/",
    });
    expect(parseTarget("http://router.cliente.pa/status", "http")).toEqual({
      ok: true,
      host: "router.cliente.pa",
      port: 80,
      url: "http://router.cliente.pa/status",
    });
  });

  it("rejects other schemes, garbage and credentials for http", () => {
    expect(parseTarget("ftp://x", "http").ok).toBe(false);
    expect(parseTarget("not a url", "http").ok).toBe(false);
    expect(parseTarget("router.cliente.pa:443", "http").ok).toBe(false);
    expect(parseTarget("http://admin:secreto@10.0.0.1/", "http")).toEqual({
      ok: false,
      error: "credentials are not allowed in the url",
    });
    expect(parseTarget("", "http").ok).toBe(false);
    expect(parseTarget(`http://x.pa/${"a".repeat(500)}`, "http").ok).toBe(false);
  });

  it("accepts host:port for tcp", () => {
    expect(parseTarget("router.cliente.pa:443", "tcp")).toEqual({
      ok: true,
      host: "router.cliente.pa",
      port: 443,
    });
    expect(parseTarget("  10.0.0.1:22 ", "tcp")).toEqual({ ok: true, host: "10.0.0.1", port: 22 });
    expect(parseTarget("a:65535", "tcp")).toEqual({ ok: true, host: "a", port: 65535 });
  });

  it("rejects malformed tcp targets", () => {
    expect(parseTarget("router", "tcp")).toEqual({ ok: false, error: "expected host:port" });
    expect(parseTarget("router:0", "tcp")).toEqual({ ok: false, error: "port out of range" });
    expect(parseTarget("router:70000", "tcp")).toEqual({ ok: false, error: "port out of range" });
    expect(parseTarget("http://router:80", "tcp").ok).toBe(false);
    expect(parseTarget("-router:80", "tcp").ok).toBe(false);
    expect(parseTarget("router.:80", "tcp").ok).toBe(false);
    expect(parseTarget(":80", "tcp").ok).toBe(false);
  });
});

describe("creditClaimDue (A1, D30)", () => {
  it("is due only when the outage is strictly longer than the threshold", () => {
    expect(creditClaimDue(360, 360)).toBe(false);
    expect(creditClaimDue(361, 360)).toBe(true);
    expect(creditClaimDue(0, 360)).toBe(false);
    expect(creditClaimDue(1, 1)).toBe(false);
    expect(creditClaimDue(2, 1)).toBe(true);
  });
});
