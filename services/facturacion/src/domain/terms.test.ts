import type { PriceTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { termsOf, TermsError } from "./terms.js";

const S1_PT: PriceTerms = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD",
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  internetPlan: { code: "conecta", name: "Conecta: gestión de enlace por sede", pricePerSite: "79.00" },
  extraUserPrice: "20.00",
  extraVisitPrice: "40.00",
  installationValue: "200.00",
  installationWaived: true,
  comboPercent: "10.00",
  slaCreditPercent: "10.00",
  slaCreditCapPercent: "100.00",
};

describe("termsOf (§5.4)", () => {
  it("normalizes the S1 snapshot", () => {
    const t = termsOf(S1_PT);
    expect(t.support).toEqual({ code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 });
    expect(t.internet).toEqual({ code: "conecta", name: "Conecta: gestión de enlace por sede", pricePerSite: "79.00" });
    expect(t.extraUserPrice).toBe("20.00");
    expect(t.extraVisitPrice).toBe("40.00");
    expect(t.installationValue).toBe("200.00");
    expect(t.installationWaived).toBe(true);
    expect(t.slaCreditPercent).toBe("10.00");
    expect(t.slaCreditCapPercent).toBe("100.00");
    expect(t.itbmsRate).toBe("0.07");
  });
  it("T-R7 combo only from the snapshot (no catalogue fallback)", () => {
    const { comboPercent: _c, ...without } = S1_PT;
    expect(termsOf(without).comboPercent).toBeNull();
    expect(termsOf({ ...S1_PT, comboPercent: "10.00" }).comboPercent).toBe("10.00");
    expect(termsOf({ ...S1_PT, comboPercent: "7.5" }).comboPercent).toBe("7.50");
  });
  it("a minimal snapshot (Conecta only, no installation, no SLA credit)", () => {
    const t = termsOf({ pricedAt: S1_PT.pricedAt, currency: "USD", itbmsRate: "0.07", internetPlan: { code: "conecta", name: "Conecta", pricePerSite: "79.00" } });
    expect(t.support).toBeUndefined();
    expect(t.installationWaived).toBe(false);
    expect(t.installationValue).toBeUndefined();
    expect(t.slaCreditPercent).toBeNull();
    expect(t.slaCreditCapPercent).toBeNull();
    expect(t.extraUserPrice).toBeUndefined();
  });
  it("T-R8 a non-USD currency throws TermsError", () => {
    expect(() => termsOf({ ...S1_PT, currency: "EUR" } as unknown as PriceTerms)).toThrow(TermsError);
  });
});
