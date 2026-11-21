import { describe, expect, it } from "vitest";

import {
  LINK_CLAUSE,
  INSTALLATION_CLAUSE,
  TEMPLATES_WITH_LINK_TERMINATION,
  type TerminationCalcInput,
  carrierCreditAmount,
  carrierCreditLine,
  terminationCalc,
  terminationLinkLine,
  unamortizedInstallation,
} from "./early-termination.js";

/** A2 contract signed 2026-11-07, 12 months, installation $200 waived; ends 2027-03-08 (00:00 Panamá) → 7 full months left. */
const BASE: TerminationCalcInput = {
  exit: "anticipada",
  templateVersion: "2026-11-A2",
  renewedCount: 0,
  installationWaived: true,
  installationValue: "200.00",
  termMonths: 12,
  initialEndAt: new Date("2027-11-07T15:00:00Z"),
  effectiveAt: new Date("2027-03-08T05:00:00Z"),
  lastComponent: true,
  slaExitEligible: false,
  internetEnds: true,
  links: [{ idx: 0, site: "Sede principal", price: "65.00" }],
  linkInputs: [{ site: "Sede principal", carrierPenalty: "300.00", penaltyRef: "OP-123", installationCost: "120.00" }],
};
const link = (r: ReturnType<typeof terminationCalc>) => r.lines.find((l) => l.kind === "enlace")!;
const inst = (r: ReturnType<typeof terminationCalc>) => r.lines.find((l) => l.kind === "instalacion");

describe("terminationCalc — installation clause (A1 and A2)", () => {
  it("charges the waived installation ÷ 12 × full months left", () => {
    const r = terminationCalc(BASE);
    expect(r.monthsLeft).toBe(7);
    expect(inst(r)).toMatchObject({ amount: "116.67", status: "cobrado", clause: INSTALLATION_CLAUSE });
    expect(inst(r)!.basis).toBe("Instalación recibida sin costo de $200.00 ÷ 12 × 7 meses que faltan = $116.67");
  });

  it("A1 contract without a resold link: only the installation line", () => {
    const r = terminationCalc({ ...BASE, templateVersion: "2026-11-A1", links: [], linkInputs: [] });
    expect(r.lines.map((l) => l.kind)).toEqual(["instalacion"]);
    expect(r.total).toBe("116.67");
    expect(r.missing).toEqual([]);
  });

  it("no installation line when the ending component is not the last one", () => {
    const r = terminationCalc({ ...BASE, lastComponent: false });
    expect(inst(r)).toBeUndefined();
    expect(r.total).toBe("370.00");
  });
});

describe("terminationCalc — link clause (A2)", () => {
  it("penalty lower than the fees left: takes the penalty, plus the unamortized link installation", () => {
    const r = terminationCalc(BASE);
    const l = link(r);
    // min(7 × 65 = 455, 300) = 300 + 120 × 7 ÷ 12 = 70.00
    expect(l).toMatchObject({ idx: 0, site: "Sede principal", amount: "370.00", status: "cobrado", clause: LINK_CLAUSE });
    expect(l.basis).toBe(
      "Menor entre 7 mensualidades del enlace × $65.00 = $455.00 y la penalidad del operador $300.00 (comprobante OP-123): se toma la penalidad del operador, $300.00 + instalación del enlace no amortizada $120.00 ÷ 12 × 7 = $70.00",
    );
    expect(r.total).toBe("486.67");
  });

  it("penalty higher than the fees left: takes the fees left", () => {
    const r = terminationCalc({ ...BASE, linkInputs: [{ site: "Sede principal", carrierPenalty: "800.00", installationCost: null }] });
    expect(link(r)).toMatchObject({ amount: "455.00", status: "cobrado" });
    expect(link(r).basis).toContain("se toma las mensualidades que faltan, $455.00");
    expect(link(r).basis).not.toContain("instalación del enlace");
  });

  it("a carrier that charges no penalty: 0 + the unamortized installation", () => {
    const r = terminationCalc({ ...BASE, linkInputs: [{ site: "Sede principal", carrierPenalty: "0", installationCost: "120.00" }] });
    expect(link(r)).toMatchObject({ amount: "70.00", status: "cobrado" });
  });

  it("missing penalty: line pending, site listed in `missing`, nothing charged for it", () => {
    const r = terminationCalc({ ...BASE, linkInputs: [] });
    expect(link(r)).toMatchObject({ amount: "0.00", status: "falta_penalidad" });
    expect(r.missing).toEqual(["Sede principal"]);
    expect(r.total).toBe("116.67");
  });

  it.each([
    ["incumplimiento_proveedor", { exit: "incumplimiento_proveedor" as const }],
    ["fallas_operador", { linkInputs: [{ site: "Sede principal", carrierPenalty: "300.00", carrierFailures: true, carrierFailuresNote: "TK-2027-0001, 0004, 0009" }] }],
    ["renovado", { renewedCount: 1 }],
    ["salida_sla", { exit: "salida_sla" as const, slaExitEligible: true }],
    ["vencimiento", { exit: "no_renovacion" as const }],
    ["vencimiento", { effectiveAt: new Date("2027-11-08T05:00:00Z") }],
    ["plantilla", { templateVersion: "2026-11-A1" }],
  ])("zero for the link: %s", (reason, over) => {
    const r = terminationCalc({ ...BASE, ...over });
    expect(link(r)).toMatchObject({ amount: "0.00", status: "sin_cargo", reason });
    expect(r.absorbed).toEqual([]);
    expect(r.missing).toEqual([]);
  });

  it("3+ carrier failures prints the reason the person entered", () => {
    const r = terminationCalc({ ...BASE, linkInputs: [{ site: "Sede principal", carrierPenalty: null, carrierFailures: true, carrierFailuresNote: "3 caídas en octubre" }] });
    expect(link(r).basis).toBe("Sin cargo por el enlace: 3 o más fallas del operador en 90 días (3 caídas en octubre)");
  });

  it("salida_sla that is not eligible still charges the link", () => {
    expect(link(terminationCalc({ ...BASE, exit: "salida_sla", slaExitEligible: false })).status).toBe("cobrado");
  });

  it("first-month guarantee: nothing charged, Vijor absorbs the carrier penalty + unamortized installation", () => {
    const r = terminationCalc({ ...BASE, exit: "garantia", effectiveAt: new Date("2026-11-20T05:00:00Z") });
    expect(r.total).toBe("0.00");
    expect(link(r)).toMatchObject({ amount: "0.00", status: "sin_cargo", reason: "garantia" });
    expect(inst(r)).toMatchObject({ amount: "0.00", status: "sin_cargo", reason: "garantia" });
    // 11 full months left: 300 + 120 × 11 ÷ 12 = 110.00
    expect(r.absorbed).toEqual([{ site: "Sede principal", idx: 0, amount: "410.00", penalty: "300.00", installation: "110.00", reference: "OP-123" }]);
  });

  it("guarantee without any entered cost absorbs nothing", () => {
    expect(terminationCalc({ ...BASE, exit: "garantia", linkInputs: [] }).absorbed).toEqual([]);
  });

  it("only the internet component's termination applies the link clause", () => {
    const r = terminationCalc({ ...BASE, internetEnds: false });
    expect(r.lines.map((l) => l.kind)).toEqual(["instalacion"]);
  });

  it("two sites: each with its own lesser-of", () => {
    const r = terminationCalc({
      ...BASE,
      lastComponent: false,
      links: [
        { idx: 0, site: "Sede principal", price: "65.00" },
        { idx: 1, site: "Bodega", price: "40.00" },
      ],
      linkInputs: [
        { site: "Sede principal", carrierPenalty: "300.00" },
        { site: "Bodega", carrierPenalty: "1000.00" },
      ],
    });
    expect(r.lines.map((l) => `${l.site}:${l.amount}`)).toEqual(["Sede principal:300.00", "Bodega:280.00"]);
    expect(r.total).toBe("580.00");
  });

  it("refuses invalid amounts and terms", () => {
    expect(() => terminationCalc({ ...BASE, linkInputs: [{ site: "Sede principal", carrierPenalty: "-5" }] })).toThrow(RangeError);
    expect(() => terminationCalc({ ...BASE, linkInputs: [{ site: "Sede principal", carrierPenalty: "5", installationCost: "abc" }] })).toThrow(RangeError);
    expect(() => terminationCalc({ ...BASE, termMonths: 0 })).toThrow(RangeError);
  });

  it("only A2 has the link clause", () => {
    expect(TEMPLATES_WITH_LINK_TERMINATION).toEqual(["2026-11-A2", "2026-11-A3"]);
    expect(unamortizedInstallation(null, 7, 12)).toBe("0.00");
    expect(unamortizedInstallation("120.00", 0, 12)).toBe("0.00");
  });
});

describe("invoice lines", () => {
  it("terminationLinkLine: ref per subscription and site, source terminacion", () => {
    const l = link(terminationCalc(BASE));
    const line = terminationLinkLine({ subscriptionId: "sub-1", componentId: "c-int", line: l });
    expect(line).toMatchObject({ ref: "terminacion_enlace:sub-1:0", code: "terminacion_enlace", source: "terminacion", amount: "370.00", qty: "1", taxable: true, componentId: "c-int" });
    expect(line.description.startsWith("Cargo por terminación anticipada del enlace — Sede principal: Menor entre")).toBe(true);
    expect(line.description.length).toBeLessThanOrEqual(300);
  });

  it("carrier credit: capped at the site's monthly link fee, negative conecta line", () => {
    expect(carrierCreditAmount("20.00", "65.00")).toBe("20.00");
    expect(carrierCreditAmount("90.00", "65.00")).toBe("65.00");
    expect(() => carrierCreditAmount("-1", "65.00")).toThrow(RangeError);
    const l = carrierCreditLine({ creditId: "cr-1", site: "Sede principal", amount: "20.00", reference: "NC-OP-77", subscriptionId: "sub-1" });
    expect(l).toMatchObject({ ref: "credito_operador:cr-1", code: "credito_operador", source: "conecta", amount: "-20.00", unitPrice: "-20.00", taxable: true });
    expect(l.description).toBe("Crédito del operador por fallas del enlace — Sede principal (ref. NC-OP-77)");
  });
});
