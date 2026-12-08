import type { ServicesTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { fullMonth, matchesSignedTotal, advanceLines } from "./recurring.js";
import { servicesCancellationApplies, servicesEarlyCancellationLine, servicesOneTimeLines, SERVICES_TEMPLATE } from "./services-billing.js";
import { termsOf } from "./terms.js";
import { fiscalAllocation, totals } from "./totals.js";

/** Negocio seguro, 1 site, 8 users (ventas' required case): MRC 116 / 8.12 / 124.12, NRC 125 / 8.75 / 133.75. */
const negocio: ServicesTerms = {
  sites: 1,
  users: 8,
  usesOwnInternet: true,
  lines: [
    { code: "vigilado", description: "Internet vigilado", chargeType: "mrc", unit: "sede", qty: 1, unitPrice: "25.00", lineTotal: "25.00" },
    { code: "seguridad", description: "Seguridad administrada", chargeType: "mrc", unit: "sede", qty: 1, unitPrice: "35.00", lineTotal: "35.00" },
    { code: "asistente_365", description: "Asistente + Microsoft 365", chargeType: "mrc", unit: "usuario", qty: 8, unitPrice: "7.00", lineTotal: "56.00" },
    { code: "instalacion", description: "Instalación con equipo incluido", chargeType: "nrc", unit: "sede", qty: 1, unitPrice: "125.00", lineTotal: "125.00" },
  ],
  nrc: { subtotal: "125.00", discount: "0.00", taxable: "125.00", itbms: "8.75", total: "133.75" },
  mrc: { subtotal: "116.00", discount: "0.00", taxable: "116.00", itbms: "8.12", total: "124.12" },
  firstPayment: "257.87",
  contractValue: "1623.19",
  termMonths: 12,
  earlyCancellationFee: "150.00",
};
const terms = termsOf({ pricedAt: "2027-01-15T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", services: negocio });
const comp = { componentId: "c1", subscriptionId: "s1", kind: "servicios" as const, startAt: new Date("2027-01-01T05:00:00Z"), effectiveEndAt: null, contractUsers: 8, sites: ["Sede 1"] };

describe("A4 services billing", () => {
  it("bills the monthly block in advance, one line per service, never the one-time lines", () => {
    const lines = advanceLines(comp, terms, "2027-02");
    expect(lines.map((l) => [l.code, l.amount, l.source])).toEqual([
      ["vigilado", "25.00", "servicios"],
      ["seguridad", "35.00", "servicios"],
      ["asistente_365", "56.00", "servicios"],
    ]);
    expect(totals(lines, "0.07")).toMatchObject({ taxable: "116.00", itbms: "8.12", total: "124.12" });
  });

  it("prorates a partial first month", () => {
    const lines = advanceLines({ ...comp, startAt: new Date("2027-02-15T05:00:00Z") }, terms, "2027-02");
    expect(lines.every((l) => l.qty === "1" && l.description.includes("prorrateo"))).toBe(true);
    expect(Number(totals(lines, "0.07").taxable)).toBeLessThan(116);
  });

  it("puts the one-time block once, apart (installation and two APs at 189)", () => {
    const withAps: ServicesTerms = {
      ...negocio,
      lines: [...negocio.lines, { code: "equipo", description: "Access point", chargeType: "nrc", unit: "unidad", qty: 2, unitPrice: "189.00", lineTotal: "378.00" }],
      nrc: { subtotal: "503.00", discount: "0.00", taxable: "503.00", itbms: "35.21", total: "538.21" },
    };
    const once = servicesOneTimeLines(withAps, "s1", "c1");
    expect(once.map((l) => [l.code, l.amount])).toEqual([
      ["instalacion", "125.00"],
      ["equipo", "378.00"],
    ]);
    expect(totals(once, "0.07").total).toBe("538.21");
    // the monthly block does not change
    expect(advanceLines(comp, termsOf({ pricedAt: "2027-01-15T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", services: withAps }), "2027-02").map((l) => l.code)).not.toContain("equipo");
  });

  it("applies a block discount to its own block only", () => {
    const disc: ServicesTerms = { ...negocio, mrc: { subtotal: "116.00", discount: "16.00", taxable: "100.00", itbms: "7.00", total: "107.00" }, nrc: { subtotal: "125.00", discount: "14.00", taxable: "111.00", itbms: "7.77", total: "118.77" } };
    const t = termsOf({ pricedAt: "2027-01-15T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", services: disc });
    const month = advanceLines(comp, t, "2027-02");
    expect(totals(month, "0.07")).toMatchObject({ discount: "16.00", taxable: "100.00", total: "107.00" });
    const once = servicesOneTimeLines(disc, "s1", "c1");
    expect(totals(once, "0.07")).toMatchObject({ discount: "14.00", total: "118.77" });
    const alloc = fiscalAllocation([...once, ...month], "0.07");
    const inst = alloc.find((a) => a.ref === once[0]?.ref);
    expect(alloc.filter((a) => a.ref.startsWith("servicio:")).reduce((s, a) => s + Number(a.discount), 0)).toBe(16);
    expect(inst?.discount).toBe("14.00");
  });

  it("matches the signed monthly total (§17 M1)", () => {
    expect(fullMonth(terms, 8, 0)).toEqual({ taxable: "116.00", total: "124.12" });
    expect(matchesSignedTotal(terms, 8, 0, "124.12")).toBe(true);
  });

  it("charges US$150 + ITBMS only for an early exit inside the initial term", () => {
    const base = { templateVersion: SERVICES_TEMPLATE, exit: "anticipada", renewedCount: 0, effectiveAt: new Date("2027-06-01"), initialEndAt: new Date("2028-01-01"), slaExitEligible: false };
    expect(servicesCancellationApplies(base)).toBe(true);
    expect(servicesCancellationApplies({ ...base, exit: "garantia" })).toBe(false);
    expect(servicesCancellationApplies({ ...base, exit: "no_renovacion" })).toBe(false);
    expect(servicesCancellationApplies({ ...base, exit: "salida_sla", slaExitEligible: true })).toBe(false);
    expect(servicesCancellationApplies({ ...base, exit: "salida_sla" })).toBe(true);
    expect(servicesCancellationApplies({ ...base, renewedCount: 1 })).toBe(false);
    expect(servicesCancellationApplies({ ...base, templateVersion: "2026-11-A3" })).toBe(false);
    expect(servicesCancellationApplies({ ...base, effectiveAt: new Date("2028-01-01") })).toBe(false);
    const line = servicesEarlyCancellationLine(negocio, "s1", "c1");
    expect(line).toMatchObject({ amount: "150.00", source: "terminacion", taxable: true });
    expect(servicesEarlyCancellationLine({ ...negocio, earlyCancellationFee: "0.00" }, "s1", "c1")).toBeNull();
  });
});
