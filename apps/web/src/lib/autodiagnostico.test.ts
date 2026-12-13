import { describe, expect, it } from "vitest";

import { jitter, latencyStats, mbps, median, runConnectionTest } from "./conn-test";
import { byteStream, clampBytes, relayDiagnostic } from "./diag-relay";

describe("connection test math", () => {
  it("median, jitter and Mbps", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(jitter([10, 14, 12])).toBe(3);
    expect(mbps(1_000_000, 1000)).toBe(8);
    expect(mbps(0, 10)).toBeNull();
  });
  it("drops the warm-up round trip and counts losses", () => {
    expect(latencyStats([200, 20, 22, null, 21])).toEqual({ latencyMs: 21, jitterMs: 1.5, lossPct: 20 });
  });
});

describe("runConnectionTest", () => {
  it("measures with a fake network and clock", async () => {
    let now = 0;
    const clock = () => now;
    const fetchImpl = ((url: string, init?: RequestInit) => {
      if (url.includes("/ping")) {
        now += 20;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      const size = url.includes("/descarga") ? Number(new URL(url, "http://x").searchParams.get("bytes")) : (init?.body as Uint8Array).byteLength;
      now += size / 1250; // 10 Mbps = 1 250 000 bytes/s → size/1250 ms
      return Promise.resolve(url.includes("/descarga") ? new Response(new Uint8Array(size)) : Response.json({ bytes: size }));
    }) as unknown as typeof fetch;
    const r = await runConnectionTest("/api/autodiagnostico", { fetchImpl, clock });
    expect(r.latencyMs).toBe(20);
    expect(r.downMbps).toBe(10);
    expect(r.upMbps).toBe(10);
    expect(r.error).toBeUndefined();
  });
  it("reports an error when the test server never answers", async () => {
    const fetchImpl = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    const r = await runConnectionTest("/x", { fetchImpl, clock: () => 0 });
    expect(r.error).toBeDefined();
    expect(r.lossPct).toBe(100);
  });
});

describe("diag relay", () => {
  it("clamps the sample size and streams exactly that many bytes", async () => {
    expect(clampBytes("abc", 10)).toBe(1);
    expect(clampBytes("999999999", 25_000_000)).toBe(25_000_000);
    const buf = await new Response(byteStream(150_000)).arrayBuffer();
    expect(buf.byteLength).toBe(150_000);
  });
  it("signs, sends only the known fields and maps the answers", async () => {
    let seen: { headers: Headers; body: string } | null = null;
    const ok = ((_u: string, init: RequestInit) => {
      seen = { headers: new Headers(init.headers), body: init.body as string };
      return Promise.resolve(Response.json({ id: "x", outcome: "completo" }, { status: 201 }));
    }) as unknown as typeof fetch;
    const env = { hmacSecret: "s".repeat(40), endpoint: "https://api.example/diagnosticos" };
    const out = await relayDiagnostic({ link: "l", step: "listo", turnstileToken: "t", evil: 1 }, { ip: "1.2.3.4" }, "vijornetworks.com", env, { fetchImpl: ok });
    expect(out).toEqual({ status: 201, body: { outcome: "completo" } });
    const sent = JSON.parse(seen!.body) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(["client", "link", "step", "turnstile"]);
    expect(seen!.headers.get("x-vijor-signature")).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);

    const gone = (() => Promise.resolve(Response.json({ detail: "enlace_invalido" }, { status: 400 }))) as unknown as typeof fetch;
    expect((await relayDiagnostic({ link: "l", step: "listo" }, {}, undefined, env, { fetchImpl: gone })).body).toMatchObject({ detail: "enlace_invalido" });
    expect((await relayDiagnostic({ step: "listo" }, {}, undefined, {}, { fetchImpl: ok })).status).toBe(503);
  });
});