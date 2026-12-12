import { describe, expect, it } from "vitest";

import { parseSiteSignature, siteDeliveryId, siteLeadEnvelope, siteSignatureHeader, verifySiteSignature } from "./site-lead.js";

/** Phase 13. The vector is shared with apps/web/src/lib/lead-relay.test.ts (Web Crypto signer of the Worker). */
const SECRET = "vijor-test-secret-0123456789abcdef0123";
const T = 1765551600;
const BODY = '{"lead":{"name":"Ana"}}';
const VECTOR = "0f81c1d4f26909431b517b3ea8e89ed59fe7c7c773c1cbbad7d2fcda6ed95a17";

describe("site lead signature", () => {
  it("matches the vector shared with the Worker", () => {
    expect(siteSignatureHeader(SECRET, T, BODY)).toBe(`t=${T},v1=${VECTOR}`);
  });

  it("accepts a fresh, matching signature (also as a Buffer, and among rotated values)", () => {
    expect(verifySiteSignature({ secret: SECRET, header: `t=${T},v1=${VECTOR}`, rawBody: BODY, nowSec: T + 10 })).toEqual({ ok: true, t: T });
    expect(verifySiteSignature({ secret: SECRET, header: `t=${T},v1=${"a".repeat(64)},v1=${VECTOR}`, rawBody: Buffer.from(BODY), nowSec: T })).toEqual({ ok: true, t: T });
  });

  it.each([
    [undefined, "falta"],
    ["", "falta"],
    ["v1=abc", "formato"],
    [`t=x,v1=${VECTOR}`, "formato"],
    [`t=${T}`, "formato"],
  ])("refuses header %s (%s)", (header, reason) => {
    expect(verifySiteSignature({ secret: SECRET, header, rawBody: BODY, nowSec: T })).toEqual({ ok: false, reason });
  });

  it("refuses old, future and tampered requests", () => {
    const header = `t=${T},v1=${VECTOR}`;
    expect(verifySiteSignature({ secret: SECRET, header, rawBody: BODY, nowSec: T + 301 })).toEqual({ ok: false, reason: "vencida" });
    expect(verifySiteSignature({ secret: SECRET, header, rawBody: BODY, nowSec: T - 301 })).toEqual({ ok: false, reason: "futura" });
    expect(verifySiteSignature({ secret: SECRET, header, rawBody: '{"lead":{"name":"Eva"}}', nowSec: T })).toEqual({ ok: false, reason: "no_coincide" });
    expect(verifySiteSignature({ secret: "otro-secreto-0123456789abcdef0123456789", header, rawBody: BODY, nowSec: T })).toEqual({ ok: false, reason: "no_coincide" });
  });

  it("parses several v1 values and ignores unknown keys", () => {
    expect(parseSiteSignature(`t=${T},v0=zz,v1=${VECTOR.toUpperCase()}`)).toEqual({ t: T, v1: [VECTOR] });
  });
});

describe("site lead envelope", () => {
  it("needs a verified Turnstile and a lead object", () => {
    expect(siteLeadEnvelope.safeParse({ lead: { name: "Ana" }, client: { ip: "190.1.1.1" }, turnstile: { verified: true } }).success).toBe(true);
    expect(siteLeadEnvelope.safeParse({ lead: { name: "Ana" }, client: {}, turnstile: { verified: false } }).success).toBe(false);
    expect(siteLeadEnvelope.safeParse({ lead: { name: "Ana" }, client: {}, turnstile: { verified: true }, extra: 1 }).success).toBe(false);
  });

  it("delivery id must be a UUID", () => {
    expect(siteDeliveryId.safeParse("0193F0C2-7A10-7C3E-9B61-3F2A5D8E9C01").data).toBe("0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01");
    expect(siteDeliveryId.safeParse("x").success).toBe(false);
    expect(siteDeliveryId.safeParse(undefined).success).toBe(false);
  });
});
