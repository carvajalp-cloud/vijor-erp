import type { ServicesTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { advanceLines } from "./recurring.js";
import {
  SERVICES_TEMPLATE_A5,
  SERVICES_TEMPLATE_A6,
  servicesA5CancellationLines,
  servicesCancellationApplies,
  servicesInstallmentLines,
  servicesOneTimeLines,
} from "./services-billing.js";
import { termsOf } from "./terms.js";
import { totals } from "./totals.js";

/** Negocio seguro, 1 site, 8 users, template 2027-01-A5 (the 2027 page): NRC 125 in 3 instalments, launch bonus. */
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
  conditions: { nrcInstallments: 3, firstMonthFree: true, guaranteeDays: 30, noticeDays: 30, relocationFee: "125.00", equipmentReplacementFee: "130.00" },
};
const termsFor = (s: ServicesTerms) => termsOf({ pricedAt: "2027-01-15T15:00:00.000Z", currency: "USD", itbmsRate: "0.07", services: s });
const comp = { componentId: "c1", subscriptionId: "s1", kind: "servicios" as const, startAt: new Date("2027-01-01T05:00:00Z"), effectiveEndAt: null, contractUsers: 8, sites: ["Sede 1"] };
const sum = (ls: { amount: string }[]) => ls.reduce((a, l) => a + Math.round(Number(l.amount) * 100), 0) / 100;

describe("A5 services billing (the 2027 page)", () => {
  it("splits the one-time block in 3 equal instalments without surcharge and never bills it at once", () => {
    const cuotas = servicesInstallmentLines(negocio, "s1", "c1");
    expect(cuotas.map((l) => [l.ref, l.amount])).toEqual([
      ["servicio_cuota:s1:1", "41.67"],
      ["servicio_cuota:s1:2", "41.67"],
      ["servicio_cuota:s1:3", "41.66"],
    ]);
    expect(totals(cuotas, "0.07").taxable).toBe("125.00");
    expect(servicesOneTimeLines(negocio, "s1", "c1")).toEqual([]);
    const contado = { ...negocio, conditions: { ...negocio.conditions!, nrcInstallments: 1 } };
    expect(servicesInstallmentLines(contado, "s1", "c1")).toEqual([]);
    expect(servicesOneTimeLines(contado, "s1", "c1").map((l) => l.amount)).toEqual(["125.00"]);
  });

  it("gives the first month free with the launch bonus (start on the 1st)", () => {
    const jan = advanceLines(comp, termsFor(negocio), "2027-01");
    expect(jan.find((l) => l.ref.startsWith("servicio_bono:"))?.amount).toBe("-116.00");
    expect(totals(jan, "0.07").total).toBe("0.00");
    const feb = advanceLines(comp, termsFor(negocio), "2027-02");
    expect(feb.some((l) => l.ref.startsWith("servicio_bono:"))).toBe(false);
    expect(totals(feb, "0.07").total).toBe("124.12");
  });

  it("splits the bonus over two invoices when the service starts mid-month: exactly one month in all", () => {
    const mid = { ...comp, startAt: new Date("2027-02-15T05:00:00Z") };
    const feb = advanceLines(mid, termsFor(negocio), "2027-02");
    const mar = advanceLines(mid, termsFor(negocio), "2027-03");
    const bono = [...feb, ...mar].filter((l) => l.ref.startsWith("servicio_bono:"));
    expect(bono).toHaveLength(2);
    expect(sum(bono)).toBe(-116);
    expect(totals(feb, "0.07").total).toBe("0.00");
    expect(advanceLines(mid, termsFor(negocio), "2027-04").some((l) => l.ref.startsWith("servicio_bono:"))).toBe(false);
  });

  it("no bonus when the snapshot has none", () => {
    const sin = { ...negocio, conditions: { ...negocio.conditions!, firstMonthFree: false } };
    expect(advanceLines(comp, termsFor(sin), "2027-01").some((l) => l.ref.startsWith("servicio_bono:"))).toBe(false);
  });

  it("early cancellation = missing months + pending instalments + the bonus month (no fixed fee)", () => {
    const base = { templateVersion: SERVICES_TEMPLATE_A5, exit: "anticipada", renewedCount: 0, effectiveAt: new Date("2027-07-01T05:00:00Z"), initialEndAt: new Date("2028-01-01T05:00:00Z"), slaExitEligible: false };
    expect(servicesCancellationApplies(base)).toBe(true);
    expect(servicesCancellationApplies({ ...base, templateVersion: SERVICES_TEMPLATE_A6 })).toBe(true);
    expect(servicesCancellationApplies({ ...base, exit: "garantia" })).toBe(false);
    expect(servicesCancellationApplies({ ...base, renewedCount: 1 })).toBe(false);
    const lines = servicesA5CancellationLines(negocio, {
      subscriptionId: "s1",
      componentId: "c1",
      effectiveAt: base.effectiveAt,
      initialEndAt: base.initialEndAt,
      billedRefs: new Set(["servicio_cuota:s1:1", "servicio_cuota:s1:2"]),
    });
    expect(lines.map((l) => [l.ref, l.amount, l.source])).toEqual([
      ["cancelacion:c1", "696.00", "terminacion"],
      ["servicio_cuota:s1:3", "41.66", "terminacion"],
      ["cancelacion_bono:c1", "116.00", "terminacion"],
    ]);
  });

  it("prorates a missing month that is partial", () => {
    const lines = servicesA5CancellationLines(
      { ...negocio, conditions: { ...negocio.conditions!, firstMonthFree: false } },
      { subscriptionId: "s1", componentId: "c1", effectiveAt: new Date("2027-12-17T05:00:00Z"), initialEndAt: new Date("2028-01-01T05:00:00Z"), billedRefs: new Set(["servicio_cuota:s1:1", "servicio_cuota:s1:2", "servicio_cuota:s1:3"]) },
    );
    expect(lines.map((l) => [l.ref, l.amount])).toEqual([["cancelacion:c1", "56.13"]]);
  });
});

