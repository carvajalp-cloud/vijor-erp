import { describe, expect, it } from "vitest";

import { parseSignatureHeader, signatureHeader, verifySignature } from "./signature.js";

const SECRET = "test-netops-webhook-secret-0123456789";
const BODY = '{"type":"ticket.requested","version":1,"occurredAt":"2026-11-10T15:00:00Z","data":{}}';
const NOW = 1_794_000_000;
const check = (header: string | undefined, nowSec = NOW, body: string = BODY, secret = SECRET) =>
  verifySignature({ secret, header, rawBody: body, nowSec, toleranceSec: 300 });

describe("verifySignature (CONTRACT §6.1)", () => {
  it.each([
    ["absent", undefined, "falta"],
    ["blank", "   ", "falta"],
    ["v1 without t", `v1=${"a".repeat(64)}`, "formato"],
    ["t not a number", `t=x,v1=${"a".repeat(64)}`, "formato"],
    ["t without v1", `t=${NOW}`, "formato"],
    ["v1 not 64 hex", `t=${NOW},v1=abc`, "formato"],
  ])("%s → %s", (_name, header, reason) => {
    expect(check(header)).toEqual({ ok: false, reason });
  });

  it("correct signature 299 s old passes", () => {
    expect(check(signatureHeader(SECRET, NOW - 299, BODY))).toEqual({ ok: true, t: NOW - 299 });
  });

  it("301 s old → vencida; 301 s in the future → futura", () => {
    expect(check(signatureHeader(SECRET, NOW - 301, BODY))).toEqual({ ok: false, reason: "vencida" });
    expect(check(signatureHeader(SECRET, NOW + 301, BODY))).toEqual({ ok: false, reason: "futura" });
  });

  it("one byte changed in the body → no_coincide", () => {
    const header = signatureHeader(SECRET, NOW, BODY);
    expect(check(header, NOW, BODY.replace("ticket", "ticket_"))).toEqual({ ok: false, reason: "no_coincide" });
  });

  it("a wrong v1 next to the right one passes (any match)", () => {
    const right = signatureHeader(SECRET, NOW, BODY).split(",v1=")[1];
    expect(check(`t=${NOW},v1=${"0".repeat(64)},v1=${right}`)).toEqual({ ok: true, t: NOW });
  });

  it("a signature made with the old secret after rotation → no_coincide", () => {
    const old = signatureHeader("old-netops-webhook-secret-0123456789", NOW, BODY);
    expect(check(old)).toEqual({ ok: false, reason: "no_coincide" });
  });

  it("signs Buffers and strings the same way", () => {
    expect(signatureHeader(SECRET, NOW, Buffer.from(BODY))).toBe(signatureHeader(SECRET, NOW, BODY));
    expect(verifySignature({ secret: SECRET, header: signatureHeader(SECRET, NOW, BODY), rawBody: Buffer.from(BODY), nowSec: NOW, toleranceSec: 300 }).ok).toBe(true);
  });

  it("parseSignatureHeader tolerates spaces and ignores unknown parts", () => {
    const v = "b".repeat(64);
    expect(parseSignatureHeader(` t=${NOW} , v0=zz , v1=${v.toUpperCase()} , junk`)).toEqual({ t: NOW, v1: [v] });
  });
});
