import { describe, expect, it, vi } from "vitest";

import { FAILED_LOOKUP_LIMIT, FailedLookupLimiter, clientIp, failedLookups } from "./failed-lookups";
import { isPreferenceToken, lookupPreference, optOutPreference } from "./mercadeo";

const T0 = 1_800_000_000_000;
const TOKEN = "a".repeat(48);

describe("FailedLookupLimiter (CONTRACT §5.5, M8)", () => {
  it("allows 30 failures a minute and blocks the 31st request", () => {
    const l = new FailedLookupLimiter();
    for (let i = 0; i < FAILED_LOOKUP_LIMIT; i++) {
      expect(l.isBlocked("198.51.100.7", T0 + i)).toBe(false);
      l.recordFailure("198.51.100.7", T0 + i);
    }
    expect(l.count("198.51.100.7", T0 + 100)).toBe(30);
    expect(l.isBlocked("198.51.100.7", T0 + 100)).toBe(true);
  });

  it("is per IP: another address is not blocked", () => {
    const l = new FailedLookupLimiter({ limit: 2 });
    l.recordFailure("a", T0);
    l.recordFailure("a", T0);
    expect(l.isBlocked("a", T0)).toBe(true);
    expect(l.isBlocked("b", T0)).toBe(false);
  });

  it("frees the IP once the failures leave the 60-s window (sliding)", () => {
    const l = new FailedLookupLimiter({ limit: 2 });
    l.recordFailure("a", T0);
    l.recordFailure("a", T0 + 30_000);
    expect(l.isBlocked("a", T0 + 59_999)).toBe(true);
    expect(l.isBlocked("a", T0 + 60_000)).toBe(false);
    expect(l.count("a", T0 + 60_000)).toBe(1);
    expect(l.count("a", T0 + 90_000)).toBe(0);
    expect(l.size).toBe(0);
  });

  it("never counts what is not recorded (valid tokens): a burst of successes stays unblocked", () => {
    const l = new FailedLookupLimiter();
    for (let i = 0; i < 1000; i++) expect(l.isBlocked("gmail", T0 + i)).toBe(false);
    expect(l.size).toBe(0);
  });

  it("bounds memory: at most limit timestamps per IP and maxKeys IPs (stalest dropped first)", () => {
    const l = new FailedLookupLimiter({ limit: 3, maxKeys: 2 });
    for (let i = 0; i < 10; i++) l.recordFailure("a", T0 + i);
    expect(l.count("a", T0 + 10)).toBe(3);
    l.recordFailure("b", T0 + 11);
    l.recordFailure("c", T0 + 12);
    expect(l.size).toBe(2);
    expect(l.count("a", T0 + 13)).toBe(0);
    expect(l.count("c", T0 + 13)).toBe(1);
  });

  it("ignores timestamps in the future of `now`", () => {
    const l = new FailedLookupLimiter({ limit: 1 });
    l.recordFailure("a", T0 + 5_000);
    expect(l.isBlocked("a", T0)).toBe(false);
  });

  it("keeps one shared limiter per process", () => {
    expect(failedLookups()).toBe(failedLookups());
  });
});

describe("clientIp", () => {
  const h = (init: Record<string, string>) => new Headers(init);
  it("takes the first x-forwarded-for address (Caddy)", () => {
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.9, 10.0.0.2" }))).toBe("203.0.113.9");
    expect(clientIp(h({ "x-forwarded-for": " 2001:db8::1 " }))).toBe("2001:db8::1");
  });
  it("falls back to x-real-ip, then to one local bucket", () => {
    expect(clientIp(h({ "x-real-ip": "198.51.100.1" }))).toBe("198.51.100.1");
    expect(clientIp(h({ "x-forwarded-for": " , " }))).toBe("local");
    expect(clientIp(h({}))).toBe("local");
  });
});

describe("mercadeo public preference client", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("checks the 48-hex token format", () => {
    expect(isPreferenceToken(TOKEN)).toBe(true);
    expect(isPreferenceToken("A".repeat(48))).toBe(false);
    expect(isPreferenceToken("a".repeat(47))).toBe(false);
    expect(isPreferenceToken(`${"a".repeat(48)}/x`)).toBe(false);
    expect(isPreferenceToken(undefined)).toBe(false);
  });

  it("never calls mercadeo for a malformed token", async () => {
    const f = vi.fn<typeof fetch>();
    expect(await lookupPreference("zzzz", f)).toEqual({ kind: "not_found" });
    expect(await optOutPreference("../x", f)).toEqual({ kind: "not_found" });
    expect(f).not.toHaveBeenCalled();
  });

  it("maps the lookup answers", async () => {
    const found = vi.fn<typeof fetch>().mockResolvedValue(json(200, { channel: "email", masked: "d***@empresa.test", status: "aceptado", extra: 1 }));
    expect(await lookupPreference(TOKEN, found)).toEqual({ kind: "found", preference: { channel: "email", masked: "d***@empresa.test", status: "aceptado" } });
    expect(found.mock.calls[0]?.[0]).toBe(`http://localhost:3018/api/v1/public/preferences/${TOKEN}`);
    expect(await lookupPreference(TOKEN, vi.fn<typeof fetch>().mockResolvedValue(json(404, {})))).toEqual({ kind: "not_found" });
    expect(await lookupPreference(TOKEN, vi.fn<typeof fetch>().mockResolvedValue(json(500, {})))).toEqual({ kind: "error" });
    expect(await lookupPreference(TOKEN, vi.fn<typeof fetch>().mockResolvedValue(json(200, { channel: "fax" })))).toEqual({ kind: "error" });
    expect(await lookupPreference(TOKEN, vi.fn<typeof fetch>().mockRejectedValue(new Error("timeout")))).toEqual({ kind: "error" });
  });

  it("maps the opt-out answers", async () => {
    const ok = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: "baja" }));
    expect(await optOutPreference(TOKEN, ok)).toEqual({ kind: "done" });
    expect(ok.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(await optOutPreference(TOKEN, vi.fn<typeof fetch>().mockResolvedValue(json(404, {})))).toEqual({ kind: "not_found" });
    expect(await optOutPreference(TOKEN, vi.fn<typeof fetch>().mockResolvedValue(json(503, {})))).toEqual({ kind: "error" });
    expect(await optOutPreference(TOKEN, vi.fn<typeof fetch>().mockRejectedValue(new Error("down")))).toEqual({ kind: "error" });
  });
});
