import { describe, expect, it } from "vitest";

import { fullMonthsBetween, TEMPLATES_WITH_TERMINATION_CLAUSE, terminationCharge, terminationLine, unservedCredit } from "./termination.js";
import { totals } from "./totals.js";

const at = (s: string) => new Date(s);
const START = at("2026-11-07T15:00Z");
const BASE = {
  exit: "anticipada" as const,
  templateVersion: "2026-11-A1" as string | null,
  renewedCount: 0,
  installationWaived: true,
  installationValue: "200.00" as string | null,
  termMonths: 12,
  initialEndAt: at("2027-11-07T15:00Z"),
  effectiveAt: at("2027-02-21T05:00Z"),
  lastComponent: true,
  slaExitEligible: false,
};

describe("fullMonthsBetween", () => {
  it("counts whole months with the end-of-month clamp", () => {
    expect(fullMonthsBetween(at("2027-02-21T05:00Z"), at("2027-11-07T15:00Z"))).toBe(8);
    expect(fullMonthsBetween(at("2026-01-31T15:00Z"), at("2026-02-28T15:00Z"))).toBe(1);
    expect(fullMonthsBetween(at("2026-01-31T15:00Z"), at("2026-02-28T14:59Z"))).toBe(0);
  });
  it("0 when to ≤ from", () => {
    expect(fullMonthsBetween(at("2027-11-07T15:00Z"), at("2027-11-07T15:00Z"))).toBe(0);
    expect(fullMonthsBetween(at("2027-12-07T15:00Z"), at("2027-11-07T15:00Z"))).toBe(0);
  });
});

describe("terminationCharge (§5.8, template 2026-11-A1)", () => {
  it("the template list", () => {
    expect(TEMPLATES_WITH_TERMINATION_CLAUSE).toEqual(["2026-11-A1", "2026-11-A2", "2026-11-A3"]);
  });
  it("anticipada on 21 Feb 2027 → 8 months, 133.33", () => {
    expect(terminationCharge(BASE)).toEqual({ amount: "133.33", monthsLeft: 8, reason: "cobrado" });
  });
  it("anticipada on 11 Dec 2026 → 10 months, 166.67", () => {
    expect(terminationCharge({ ...BASE, effectiveAt: at("2026-12-11T05:00Z") })).toEqual({ amount: "166.67", monthsLeft: 10, reason: "cobrado" });
  });
  it("at the initial end → 0, vencimiento", () => {
    expect(terminationCharge({ ...BASE, effectiveAt: at("2027-11-07T15:00Z") })).toEqual({ amount: "0.00", monthsLeft: 0, reason: "vencimiento" });
  });
  it("installation not waived → 0, instalacion_cobrada", () => {
    expect(terminationCharge({ ...BASE, installationWaived: false })).toMatchObject({ amount: "0.00", reason: "instalacion_cobrada" });
  });
  it("renewed period → 0, renovado", () => {
    expect(terminationCharge({ ...BASE, renewedCount: 1 })).toMatchObject({ amount: "0.00", reason: "renovado" });
  });
  it("salida_sla eligible / not eligible", () => {
    expect(terminationCharge({ ...BASE, exit: "salida_sla", slaExitEligible: true })).toMatchObject({ amount: "0.00", reason: "salida_sla" });
    expect(terminationCharge({ ...BASE, exit: "salida_sla", slaExitEligible: false })).toEqual({ amount: "133.33", monthsLeft: 8, reason: "cobrado" });
  });
  it("incumplimiento_proveedor / garantia / no_renovacion → 0 with their reason", () => {
    expect(terminationCharge({ ...BASE, exit: "incumplimiento_proveedor" })).toMatchObject({ amount: "0.00", reason: "incumplimiento_proveedor" });
    expect(terminationCharge({ ...BASE, exit: "garantia" })).toMatchObject({ amount: "0.00", reason: "garantia" });
    expect(terminationCharge({ ...BASE, exit: "no_renovacion" })).toMatchObject({ amount: "0.00", reason: "vencimiento" });
  });
  it("a partial cancellation → 0, parcial", () => {
    expect(terminationCharge({ ...BASE, lastComponent: false })).toMatchObject({ amount: "0.00", reason: "parcial" });
  });
  it("a template without the clause → 0, plantilla", () => {
    expect(terminationCharge({ ...BASE, templateVersion: null })).toMatchObject({ amount: "0.00", reason: "plantilla" });
    expect(terminationCharge({ ...BASE, templateVersion: "2026-11" })).toMatchObject({ amount: "0.00", reason: "plantilla" });
  });
  it("no installation value → 0.00; an invalid term throws", () => {
    expect(terminationCharge({ ...BASE, installationValue: null })).toMatchObject({ amount: "0.00", reason: "cobrado" });
    expect(() => terminationCharge({ ...BASE, termMonths: 0 })).toThrow(RangeError);
  });
});

describe("terminationLine", () => {
  it("text and totals of the closing invoice (demo step 11: 142.66)", () => {
    const l = terminationLine({ subscriptionId: "sub-1", installationValue: "200", termMonths: 12, monthsLeft: 8, amount: "133.33" });
    expect(l).toEqual({
      ref: "terminacion:sub-1",
      code: "terminacion_anticipada",
      description: "Cargo por terminación anticipada: instalación de $200.00 ÷ 12 × 8 meses",
      qty: "1",
      unitPrice: "133.33",
      amount: "133.33",
      source: "terminacion",
      subscriptionId: "sub-1",
      taxable: true,
    });
    expect(totals([l], "0.07")).toMatchObject({ itbms: "9.33", total: "142.66" });
  });
});

describe("unservedCredit (§5.8)", () => {
  const end = at("2027-02-21T05:00Z");
  it("plan 375.00 billed for Feb 2027, end 21 Feb → 107.14", () => {
    expect(unservedCredit("375.00", "375.00", "2027-02", START, end)).toBe("107.14");
  });
  it("usuarios 40.00, same → 11.43", () => {
    expect(unservedCredit("40.00", "40.00", "2027-02", START, end)).toBe("11.43");
  });
  it("conecta 79.00 for Jan 2027, end 22 Jan (21 of 31 served) → 25.48", () => {
    expect(unservedCredit("79.00", "79.00", "2027-01", START, at("2027-01-22T05:00Z"))).toBe("25.48");
  });
  it("end after the period → 0.00", () => {
    expect(unservedCredit("375.00", "375.00", "2027-01", START, end)).toBe("0.00");
  });
  it("a prorated first month ending inside it credits only the unserved days", () => {
    // billed 300.00 (24 of 30); ends 21 Nov (14 days served) → due 175.00
    expect(unservedCredit("300.00", "375.00", "2026-11", START, at("2026-11-21T05:00Z"))).toBe("125.00");
  });
});
