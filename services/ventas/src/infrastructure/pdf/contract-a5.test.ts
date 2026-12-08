import type { ServicesTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { type ContractView, clauses } from "./contract.html.js";

const services: ServicesTerms = {
  sites: 1,
  users: 8,
  usesOwnInternet: true,
  lines: [
    { code: "vigilado", description: "Internet vigilado", chargeType: "mrc", unit: "sede", qty: 1, unitPrice: "25.00", lineTotal: "25.00" },
    { code: "instalacion", description: "Instalación con equipo incluido", chargeType: "nrc", unit: "sede", qty: 1, unitPrice: "125.00", lineTotal: "125.00" },
  ],
  nrc: { subtotal: "125.00", discount: "0.00", taxable: "125.00", itbms: "8.75", total: "133.75" },
  mrc: { subtotal: "25.00", discount: "0.00", taxable: "25.00", itbms: "1.75", total: "26.75" },
  firstPayment: "160.50",
  contractValue: "454.75",
  termMonths: 12,
  earlyCancellationFee: "150.00",
  conditions: { nrcInstallments: 3, firstMonthFree: true, guaranteeDays: 30, noticeDays: 30, relocationFee: "125.00", equipmentReplacementFee: "130.00" },
};
const view = (s: ServicesTerms) => ({ quoteNumber: "PS-2027-0001", priceTerms: { pricedAt: "2027-01-15T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", services: s } }) as unknown as ContractView;
const text = (s: ServicesTerms) => clauses(view(s)).map((c) => JSON.stringify(c)).join("\n");

describe("contract template 2027-01-A5 (the 2027 page)", () => {
  it("has the page's guarantee, month-to-month term, instalments, bonus, cancellation, relocation and equipment", () => {
    const t = text(services);
    expect(t).toContain("Garantía de 30 días");
    expect(t).toContain("12 meses desde el inicio del servicio (la instalación)");
    expect(t).toContain("sigue mes a mes");
    expect(t).toContain("en 3 cuotas mensuales de US$44.58 sin recargo");
    expect(t).toContain("Bono de lanzamiento");
    expect(t).toContain("las mensualidades que falten para completar los 12 meses, las cuotas de instalación pendientes y el mes regalado con el bono");
    expect(t).toContain("nueva instalación de US$125.00");
    expect(t).toContain("se cobra a US$130.00");
    expect(t).not.toContain("US$150.00");
  });

  it("keeps A4 as it was for snapshots without conditions", () => {
    const { conditions: _c, ...a4 } = services;
    const t = text(a4);
    expect(t).toContain("US$150.00");
    expect(t).not.toContain("Garantía de 30 días");
  });
});
