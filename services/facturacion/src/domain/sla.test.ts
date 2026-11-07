import type { PriceTerms } from "@vijor/events";
import { describe, expect, it, vi } from "vitest";

import { slaCreditLine, slaCredits, slaExitWindow, supportFeeBasis, type BreachFacts } from "./sla.js";
import { termsOf } from "./terms.js";

const S1_PT: PriceTerms = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD",
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  internetPlan: { code: "conecta", name: "Conecta: gestión de enlace por sede", pricePerSite: "79.00" },
  extraUserPrice: "20.00",
  comboPercent: "10.00",
  slaCreditPercent: "10.00",
  slaCreditCapPercent: "100.00",
};
const S1 = termsOf(S1_PT);
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2027-01-04T15:00:00Z");
const day = (n: number) => new Date(T0.getTime() + n * DAY);

describe("supportFeeBasis (§5.7)", () => {
  it("S1 with and without the combo", () => {
    expect(supportFeeBasis(S1, 17, true)).toBe("373.50");
    expect(supportFeeBasis(S1, 17, false)).toBe("415.00");
  });
  it("Básico 150 with 5 users", () => {
    const t = termsOf({ ...S1_PT, supportPlan: { code: "basico", name: "Básico", price: "150.00", maxUsers: 5, visitsIncluded: 1 } });
    expect(supportFeeBasis(t, 5, false)).toBe("150.00");
  });
  it("no support plan → 0.00; combo active without a snapshot percent → no discount", () => {
    const { supportPlan: _s, ...conectaOnly } = S1_PT;
    expect(supportFeeBasis(termsOf(conectaOnly), 0, true)).toBe("0.00");
    const { comboPercent: _c, ...noCombo } = S1_PT;
    expect(supportFeeBasis(termsOf(noCombo), 17, true)).toBe("415.00");
  });
});

describe("slaCredits (§5.7)", () => {
  const breaches = (n: number, period = "2027-01"): BreachFacts[] => Array.from({ length: n }, (_, i) => ({ ticketId: `t-${i + 1}`, period, breachedAt: day(i) }));
  const basis = () => "373.50";
  const none = () => "0.00";
  it("1 breach → 10 % of the basis", () => {
    expect(slaCredits(breaches(1), basis, "10.00", "100.00", none)).toEqual([{ ticketId: "t-1", period: "2027-01", amount: "37.35" }]);
  });
  it("11 breaches in a period: the 11th hits the 100 % cap", () => {
    const r = slaCredits(breaches(11), basis, "10.00", "100.00", none);
    expect(r.slice(0, 10).every((c) => c.amount === "37.35")).toBe(true);
    expect(r[10]?.amount).toBe("0.00");
    expect(r.reduce((a, c) => a + Number(c.amount), 0).toFixed(2)).toBe("373.50");
  });
  it("what the period already credited counts against the cap", () => {
    expect(slaCredits(breaches(2), basis, "10.00", "100.00", () => "336.15").map((c) => c.amount)).toEqual(["37.35", "0.00"]);
  });
  it("no cap → every breach credits", () => {
    expect(slaCredits(breaches(11), basis, "10.00", null, none).every((c) => c.amount === "37.35")).toBe(true);
  });
  it("orders by breachedAt and caps each period on its own, reading creditedOf once per period", () => {
    const creditedOf = vi.fn(() => "0.00");
    const input: BreachFacts[] = [
      { ticketId: "late", period: "2027-02", breachedAt: day(40) },
      { ticketId: "early", period: "2027-01", breachedAt: day(1) },
      { ticketId: "mid", period: "2027-01", breachedAt: day(2) },
    ];
    const r = slaCredits(input, (p) => (p === "2027-01" ? "373.50" : "415.00"), "10.00", "15.00", creditedOf);
    expect(r).toEqual([
      { ticketId: "early", period: "2027-01", amount: "37.35" },
      { ticketId: "mid", period: "2027-01", amount: "18.68" },
      { ticketId: "late", period: "2027-02", amount: "41.50" },
    ]);
    expect(creditedOf).toHaveBeenCalledTimes(2);
  });
});

describe("slaCreditLine", () => {
  it("negative line with the breach month", () => {
    expect(slaCreditLine({ ticketId: "t-1", ticketNumber: "TK-2027-0001", period: "2027-01", amount: "37.35", componentId: "c-sup", subscriptionId: "sub-1" })).toEqual({
      ref: "sla:t-1",
      code: "credito_sla",
      description: "Crédito por tiempo de atención incumplido — ticket TK-2027-0001 (enero de 2027)",
      qty: "1",
      unitPrice: "-37.35",
      amount: "-37.35",
      source: "credito_sla",
      period: "2027-01",
      componentId: "c-sup",
      subscriptionId: "sub-1",
      taxable: true,
    });
  });
});

describe("slaExitWindow (§5.7, §17 H4)", () => {
  const b = [day(0), day(30), day(60)];
  it("breaches day 0, 30, 60: eligible at day 60 until day 90", () => {
    const r = slaExitWindow(b, day(60));
    expect(r).toEqual({ eligible: true, count90: 3, until: day(90) });
  });
  it("still eligible on day 90, not on day 91", () => {
    expect(slaExitWindow(b, day(90)).eligible).toBe(true);
    const late = slaExitWindow(b, day(91));
    expect(late.eligible).toBe(false);
    expect(late.until).toEqual(day(90));
  });
  it("breaches day 0, 50, 95: no window holds 3 at day 96", () => {
    const r = slaExitWindow([day(0), day(50), day(95)], day(96));
    expect(r.eligible).toBe(false);
    expect(r.until).toBeNull();
    expect(r.count90).toBe(2);
  });
  it("2 breaches only: not eligible, until null", () => {
    expect(slaExitWindow([day(0), day(1)], day(2))).toEqual({ eligible: false, count90: 2, until: null });
  });
  it("H4: 2 tickets × 2 kinds (4 rows) are eligible", () => {
    expect(slaExitWindow([day(0), day(0), day(10), day(10)], day(11))).toEqual({ eligible: true, count90: 4, until: day(40) });
  });
  it("H4: sin_credito rows count (3 tickets on a snapshot without slaCreditPercent)", () => {
    expect(slaExitWindow([day(0), day(0), day(1)], day(1)).eligible).toBe(true);
  });
  it("breaches after the instant are ignored", () => {
    expect(slaExitWindow([day(0), day(1), day(5)], day(2)).eligible).toBe(false);
  });
});
