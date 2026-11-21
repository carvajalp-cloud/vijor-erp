import { describe, expect, it } from "vitest";

import {
  CONTRACT_TEMPLATE_VERSION,
  LEGACY_DECLARATIONS_VERSION,
  OTP_MAX_ATTEMPTS,
  SIGNER_ID_LABEL,
  SIGNER_ID_TYPES,
  formatNumber,
  generateOtp,
  hashOtp,
  normalizeRuc,
  normalizeSignerId,
  sha256,
  signingDeclarations,
  termEnd,
  verifyOtp,
} from "./contract.js";

describe("sha256", () => {
  it("hex digest of the bytes", () => {
    expect(sha256(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("numbering and term", () => {
  it("formats COT/CON numbers per year", () => {
    expect(formatNumber("COT", 2026, 7)).toBe("COT-2026-0007");
    expect(formatNumber("CON", 2027, 1234)).toBe("CON-2027-1234");
  });
  it("12-month term ends the same day a year later, clamped at month end", () => {
    expect(termEnd(new Date("2026-11-15T05:00:00Z")).toISOString()).toBe("2027-11-15T05:00:00.000Z");
    expect(termEnd(new Date("2028-02-29T05:00:00Z")).toISOString()).toBe("2029-02-28T05:00:00.000Z");
    expect(termEnd(new Date("2026-01-31T05:00:00Z"), 1).toISOString()).toBe("2026-02-28T05:00:00.000Z");
  });
});

describe("OTP policy", () => {
  const contractId = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2c";
  const now = new Date("2026-11-06T20:00:00Z");
  const fresh = (code: string) => ({ codeHash: hashOtp(code, contractId), expiresAt: new Date(now.getTime() + 60_000), attempts: 0, consumedAt: null });

  it("generates 6 digits", () => {
    for (let i = 0; i < 20; i++) expect(generateOtp()).toMatch(/^\d{6}$/);
  });
  it("accepts the right code once and refuses the wrong, expired or exhausted ones", () => {
    expect(verifyOtp(fresh("123456"), "123456", contractId, now)).toEqual({ ok: true });
    expect(verifyOtp(fresh("123456"), "654321", contractId, now)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyOtp({ ...fresh("123456"), expiresAt: now }, "123456", contractId, now)).toEqual({ ok: false, reason: "expired" });
    expect(verifyOtp({ ...fresh("123456"), attempts: OTP_MAX_ATTEMPTS }, "123456", contractId, now)).toEqual({ ok: false, reason: "too_many_attempts" });
    expect(verifyOtp({ ...fresh("123456"), consumedAt: now }, "123456", contractId, now)).toEqual({ ok: false, reason: "consumed" });
  });
  it("binds the hash to the contract", () => {
    expect(hashOtp("123456", contractId)).not.toBe(hashOtp("123456", "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2d"));
  });
});

describe("RUC", () => {
  it("normalises spacing and case only", () => {
    expect(normalizeRuc(" 155586305-2-2014 ")).toBe("155586305-2-2014");
    expect(normalizeRuc("8-123-456 ")).toBe("8-123-456");
  });
});

describe("signer identity (A1, D19)", () => {
  it("normalises a Panamá cédula and refuses impossible ones", () => {
    expect(normalizeSignerId("cedula", "8-123-4567")).toBe("8-123-4567");
    expect(normalizeSignerId("cedula", " pe-12-345 ")).toBe("PE-12-345");
    expect(normalizeSignerId("cedula", "8--123-456")).toBe("8-123-456");
    for (const ok of ["E-8-123456", "N-19-1234", "1AV-12-345", "10PI-1-234", "13-1-1"]) expect(normalizeSignerId("cedula", ok)).toBe(ok);
    for (const bad of ["14-1-1", "0-1-1", "8-123", "8123456", ""]) expect(normalizeSignerId("cedula", bad)).toBeNull();
  });
  it("normalises passports and RUCs", () => {
    expect(normalizeSignerId("pasaporte", "ab12345")).toBe("AB12345");
    expect(normalizeSignerId("pasaporte", "12")).toBeNull();
    for (const ok of ["155586305-2-2014", "NT-0001-1234", "8-123-4567"]) expect(normalizeSignerId("ruc", ok)).toBe(ok);
    expect(normalizeSignerId("ruc", "x")).toBeNull();
    expect(SIGNER_ID_TYPES.map((t) => SIGNER_ID_LABEL[t])).toEqual(["Cédula", "Pasaporte", "RUC"]);
  });
});

describe("signing declarations (A1, D23)", () => {
  it("the A1 set names both annexes and the remote-access clause", () => {
    const d = signingDeclarations({ company: "Fase Dos, S.A.", number: "CON-2026-0001", templateVersion: "2026-11-A1" });
    expect(d.version).toBe("2026-11-A1");
    expect(d.items).toEqual([
      {
        key: "aceptacion",
        text: "He leído el contrato CON-2026-0001 y sus anexos A (acuerdo de confidencialidad) y B (tratamiento de datos personales), y los acepto en nombre de Fase Dos, S.A.. Acepto firmarlos con el código de verificación de un solo uso que recibí.",
      },
      { key: "facultades", text: "Declaro que tengo facultades para obligar a Fase Dos, S.A. con esta firma y que los datos de identidad que escribí son verdaderos." },
      {
        key: "acceso_remoto",
        text: "Autorizo expresamente a Vijor Networks, S.A. a acceder de forma remota a los equipos y sistemas de Fase Dos, S.A., con el alcance y las condiciones de la cláusula «Acceso remoto y custodia de credenciales» del contrato.",
      },
    ]);
  });
  it("A3: new contracts use template 2026-11-A3 with the same declarations; A1 and A2 contracts keep their version", () => {
    expect(CONTRACT_TEMPLATE_VERSION).toBe("2026-11-A3");
    const a1 = signingDeclarations({ company: "Fase Dos, S.A.", number: "CON-2026-0001", templateVersion: "2026-11-A1" });
    const a2 = signingDeclarations({ company: "Fase Dos, S.A.", number: "CON-2026-0001", templateVersion: "2026-11-A2" });
    const a3 = signingDeclarations({ company: "Fase Dos, S.A.", number: "CON-2026-0001", templateVersion: CONTRACT_TEMPLATE_VERSION });
    expect(a3.version).toBe("2026-11-A3");
    expect(a2.version).toBe("2026-11-A2");
    expect(a1.version).toBe("2026-11-A1");
    expect(a2.items).toEqual(a1.items);
    expect(a3.items).toEqual(a1.items);
    expect(signingDeclarations({ company: "X", number: "CON-1", templateVersion: "2099-01-Z9" }).version).toBe(LEGACY_DECLARATIONS_VERSION);
  });
  it("contracts issued before A1 get the legacy set", () => {
    const d = signingDeclarations({ company: "Fase Dos, S.A.", number: "CON-2026-0001", templateVersion: null });
    expect(d.version).toBe(LEGACY_DECLARATIONS_VERSION);
    expect(d.items.map((i) => i.key)).toEqual(["aceptacion", "facultades", "acceso_remoto"]);
    expect(d.items[0]!.text).toContain("el acuerdo de confidencialidad anexo");
    expect(d.items[2]!.text).toContain("para prestar el servicio contratado");
    expect(d.items.some((i) => i.text.includes("Anexo B") || i.text.includes("«"))).toBe(false);
  });
});
