import { describe, expect, it, vi } from "vitest";

import { relayLead, signatureHeader, verifyTurnstile, visitorIp } from "./lead-relay";

/** Phase 13. VECTOR is shared with services/ventas/src/domain/site-lead.test.ts (node:crypto verifier). */
const SECRET = "vijor-test-secret-0123456789abcdef0123";
const T = 1765551600;
const VECTOR = "0f81c1d4f26909431b517b3ea8e89ed59fe7c7c773c1cbbad7d2fcda6ed95a17";
const ENV = { turnstileSecret: "ts-secret", hmacSecret: SECRET, endpoint: "https://api.vijornetworks.com/leads", envName: "prod" };
const LEAD = { kind: "contacto", name: "Ana", phone: "61124242", consent: true, website: "", turnstileToken: "tok" };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("signatureHeader (Web Crypto)", () => {
  it("matches the vector ventas verifies", async () => {
    expect(await signatureHeader(SECRET, T, '{"lead":{"name":"Ana"}}')).toBe(`t=${T},v1=${VECTOR}`);
  });
});

describe("verifyTurnstile", () => {
  it("posts the token and the visitor IP to siteverify", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(200, { success: true, hostname: "vijornetworks.com" })));
    expect(await verifyTurnstile("tok", "190.1.2.3", ENV, fetchImpl as unknown as typeof fetch)).toEqual({ ok: true, hostname: "vijornetworks.com" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect((init.body as URLSearchParams).get("remoteip")).toBe("190.1.2.3");
    expect((init.body as URLSearchParams).get("secret")).toBe("ts-secret");
  });

  it("refuses a missing or rejected token, and fails closed without a secret outside dev/test", async () => {
    const no = vi.fn(() => Promise.resolve(json(200, { success: false })));
    expect(await verifyTurnstile(undefined, undefined, ENV, no as unknown as typeof fetch)).toEqual({ ok: false, reason: "sin_token" });
    expect(await verifyTurnstile("tok", undefined, ENV, no as unknown as typeof fetch)).toEqual({ ok: false, reason: "rechazado" });
    expect(await verifyTurnstile("tok", undefined, { ...ENV, turnstileSecret: undefined })).toEqual({ ok: false, reason: "no_configurado" });
    expect(await verifyTurnstile("tok", undefined, { ...ENV, turnstileSecret: undefined, envName: "test" })).toEqual({ ok: true });
    const boom = vi.fn(() => Promise.reject(new Error("network")));
    expect(await verifyTurnstile("tok", undefined, ENV, boom as unknown as typeof fetch)).toEqual({ ok: false, reason: "error" });
  });
});

describe("relayLead", () => {
  it("signs the envelope, drops the Turnstile token and forwards the visitor evidence", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(201, { id: "lead-1" })));
    const out = await relayLead(LEAD, { ip: "190.1.2.3", userAgent: "UA" }, "vijornetworks.com", ENV, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => T * 1000,
      deliveryId: "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01",
    });
    expect(out).toEqual({ status: 201, body: { id: "lead-1" } });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe(ENV.endpoint);
    const raw = (init.body as string);
    const sent = JSON.parse(raw) as { lead: Record<string, unknown>; client: unknown; turnstile: unknown };
    expect(sent.lead).not.toHaveProperty("turnstileToken");
    expect(sent.lead["name"]).toBe("Ana");
    expect(sent.client).toEqual({ ip: "190.1.2.3", userAgent: "UA" });
    expect(sent.turnstile).toEqual({ verified: true, hostname: "vijornetworks.com" });
    expect(init.headers["x-vijor-delivery"]).toBe("0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01");
    expect(init.headers["x-vijor-signature"]).toBe(await signatureHeader(SECRET, T, raw));
  });

  it("a duplicate delivery (200) is still a success for the visitor", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(200, { id: null, duplicate: true })));
    expect(await relayLead(LEAD, {}, undefined, ENV, { fetchImpl: fetchImpl as unknown as typeof fetch })).toEqual({ status: 201, body: { id: null } });
  });

  it("passes field errors through so the form can mark the field", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(400, { status: 400, detail: "validation failed", errors: [{ path: "phone", message: "x" }] })));
    expect(await relayLead(LEAD, {}, undefined, ENV, { fetchImpl: fetchImpl as unknown as typeof fetch })).toEqual({
      status: 400,
      body: { status: 400, detail: "validation failed", errors: [{ path: "phone", message: "x" }] },
    });
  });

  it.each([500, 502, 503, 401, 404])("ERP answer %i → WhatsApp fallback", async (code) => {
    const fetchImpl = vi.fn(() => Promise.resolve(json(code, {})));
    expect((await relayLead(LEAD, {}, undefined, ENV, { fetchImpl: fetchImpl as unknown as typeof fetch })).status).toBe(503);
  });

  it("network error or missing configuration → WhatsApp fallback, nothing sent without a secret", async () => {
    const boom = vi.fn(() => Promise.reject(new Error("timeout")));
    expect((await relayLead(LEAD, {}, undefined, ENV, { fetchImpl: boom as unknown as typeof fetch })).body).toEqual({ status: 503, detail: "erp_no_disponible", fallback: "whatsapp" });
    const never = vi.fn();
    expect((await relayLead(LEAD, {}, undefined, { ...ENV, hmacSecret: undefined }, { fetchImpl: never as unknown as typeof fetch })).status).toBe(503);
    expect(never).not.toHaveBeenCalled();
  });
});

describe("visitorIp", () => {
  it("prefers CF-Connecting-IP, then the first X-Forwarded-For hop", () => {
    expect(visitorIp(new Headers({ "cf-connecting-ip": "190.1.1.1", "x-forwarded-for": "10.0.0.1" }))).toBe("190.1.1.1");
    expect(visitorIp(new Headers({ "x-forwarded-for": "190.2.2.2, 10.0.0.1" }))).toBe("190.2.2.2");
    expect(visitorIp(new Headers())).toBeUndefined();
  });
});
