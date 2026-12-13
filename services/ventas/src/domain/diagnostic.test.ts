import { describe, expect, it } from "vitest";

import { BILL_MAX_BYTES, decodeBill, diagnosticOutcome, diagnosticSummary, siteDiagnosticEnvelope, signDiagnosticLink, verifyDiagnosticLink } from "./diagnostic.js";

const SECRET = "s".repeat(40);
const LEAD = "0191c0e0-0000-7000-8000-0000000000aa";
const A = { users: 6, sites: 1, businessType: "Farmacia", problems: [] as never[] };
const C = { downMbps: 48.2, upMbps: 9.1, latencyMs: 21, jitterMs: 3, lossPct: 0 };

describe("diagnosticOutcome", () => {
  it("is complete only at the end, with answers and a measurement", () => {
    expect(diagnosticOutcome("listo", A, C)).toBe("completo");
    expect(diagnosticOutcome("factura", A, C)).toBe("fallido");
    expect(diagnosticOutcome("listo", undefined, C)).toBe("fallido");
    expect(diagnosticOutcome("listo", A, undefined)).toBe("fallido");
    expect(diagnosticOutcome("listo", A, { ...C, error: "timeout" })).toBe("fallido");
    expect(diagnosticOutcome("listo", A, { ...C, downMbps: 0 })).toBe("fallido");
    expect(diagnosticOutcome("listo", A, { ...C, latencyMs: null })).toBe("fallido");
  });
});

describe("diagnosticSummary", () => {
  it("says where the customer stopped, never a measurement", () => {
    expect(diagnosticSummary("completo", "listo", A)).toBe("Autodiagnóstico completo (Farmacia, 6 usuarios)");
    expect(diagnosticSummary("fallido", "prueba", { ...A, users: 1 })).toBe("Autodiagnóstico sin terminar: se quedó en la prueba de conexión (Farmacia, 1 usuario)");
    expect(diagnosticSummary("fallido", "preguntas", undefined)).toContain("sin respuestas");
    expect(diagnosticSummary("completo", "listo", A)).not.toMatch(/mbps|velocidad/i);
  });
});

describe("decodeBill", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);
  it("accepts bytes that match the declared type", () => {
    const r = decodeBill({ contentType: "image/jpeg", data: jpeg.toString("base64") });
    expect(r.ok && r.ext).toBe("jpg");
    expect(decodeBill({ contentType: "application/pdf", data: Buffer.from("%PDF-1.7 x").toString("base64") }).ok).toBe(true);
  });
  it("refuses a mismatch, bad base64, empty or oversize data", () => {
    expect(decodeBill({ contentType: "image/png", data: jpeg.toString("base64") }).ok).toBe(false);
    expect(decodeBill({ contentType: "image/jpeg", data: "no es base64!" }).ok).toBe(false);
    expect(decodeBill({ contentType: "image/jpeg", data: "" }).ok).toBe(false);
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(BILL_MAX_BYTES)]);
    expect(decodeBill({ contentType: "image/jpeg", data: big.toString("base64") }).ok).toBe(false);
  });
});

describe("siteDiagnosticEnvelope", () => {
  const base = { step: "listo", answers: A, connection: C, client: {}, turnstile: { verified: true } };
  it("needs a link or a contact, and a verified Turnstile", () => {
    expect(siteDiagnosticEnvelope.safeParse({ ...base, link: "x" }).success).toBe(true);
    expect(siteDiagnosticEnvelope.safeParse({ ...base, contact: { name: "Ana" } }).success).toBe(true);
    expect(siteDiagnosticEnvelope.safeParse(base).success).toBe(false);
    expect(siteDiagnosticEnvelope.safeParse({ ...base, link: "x", turnstile: { verified: false } }).success).toBe(false);
    expect(siteDiagnosticEnvelope.safeParse({ ...base, link: "x", extra: 1 }).success).toBe(false);
  });
});

describe("diagnostic link", () => {
  const now = 1_800_000_000;
  it("round-trips and expires", () => {
    const { token, exp } = signDiagnosticLink(SECRET, LEAD, now);
    expect(exp).toBe(now + 14 * 86_400);
    expect(verifyDiagnosticLink(SECRET, token, now)).toEqual({ ok: true, leadId: LEAD });
    expect(verifyDiagnosticLink(SECRET, token, exp + 1)).toEqual({ ok: false, reason: "vencido" });
  });
  it("refuses another secret, a changed lead or a malformed token", () => {
    const { token } = signDiagnosticLink(SECRET, LEAD, now);
    expect(verifyDiagnosticLink("t".repeat(40), token, now)).toEqual({ ok: false, reason: "no_coincide" });
    const other = token.replace(LEAD, "0191c0e0-0000-7000-8000-0000000000ab");
    expect(verifyDiagnosticLink(SECRET, other, now)).toEqual({ ok: false, reason: "no_coincide" });
    expect(verifyDiagnosticLink(SECRET, "a.b", now)).toEqual({ ok: false, reason: "formato" });
    expect(verifyDiagnosticLink(SECRET, `${LEAD}.12.zz`, now)).toEqual({ ok: false, reason: "formato" });
  });
});
