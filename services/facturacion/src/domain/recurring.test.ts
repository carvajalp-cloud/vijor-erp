import type { PriceTerms } from "@vijor/events";
import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  advanceLines,
  comboActiveAt,
  comboLine,
  contractedExtraUsers,
  fullMonth,
  installationLine,
  itemsMonthly,
  matchesSignedTotal,
  oneTimeItemLines,
  type ComponentFacts,
  type LineDraft,
} from "./recurring.js";
import { termsOf, TermsError } from "./terms.js";
import { totals } from "./totals.js";

const at = (s: string) => new Date(s);
const S1_PT: PriceTerms = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD",
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  internetPlan: { code: "conecta", name: "Conecta: internet gestionado por sede", pricePerSite: "79.00" },
  extraUserPrice: "20.00",
  extraVisitPrice: "40.00",
  installationValue: "200.00",
  installationWaived: true,
  comboPercent: "10.00",
  slaCreditPercent: "10.00",
  slaCreditCapPercent: "100.00",
};
const S1 = termsOf(S1_PT);
const START = at("2026-11-07T15:00Z");
const SUP: ComponentFacts = { componentId: "c-sup", subscriptionId: "sub-1", kind: "soporte", startAt: START, effectiveEndAt: null, contractUsers: 17, sites: [] };
const INT: ComponentFacts = { componentId: "c-int", subscriptionId: "sub-1", kind: "internet", startAt: START, effectiveEndAt: null, contractUsers: 0, sites: ["Sede principal"] };

function invoiceOf(period: string, sup = SUP): LineDraft[] {
  const support = advanceLines(sup, S1, period);
  const conecta = advanceLines(INT, S1, period);
  const combo = comboLine(support, S1.comboPercent, `combo:${sup.componentId}:${period}`, period);
  return [...support, ...conecta, ...(combo ? [combo] : [])];
}

describe("advanceLines + comboLine (§5.4)", () => {
  it("T-R1 a full month equals the contract's monthlyTotal (484.18)", () => {
    const lines = invoiceOf("2026-12");
    expect(lines.map((l) => [l.source, l.amount])).toEqual([
      ["plan", "375.00"],
      ["usuarios_contratados", "40.00"],
      ["conecta", "79.00"],
      ["combo", "-41.50"],
    ]);
    expect(lines[0]).toMatchObject({ ref: "plan:c-sup:2026-12", code: "negocio", description: "Plan Negocio (hasta 15 usuarios) — diciembre de 2026", qty: "1", unitPrice: "375.00", taxable: true, period: "2026-12", subscriptionId: "sub-1" });
    expect(lines[1]).toMatchObject({ ref: "usuarios:c-sup:2026-12", code: "usuario_adicional", description: "Usuarios adicionales contratados (2 × $20.00) — diciembre de 2026", qty: "2", unitPrice: "20.00" });
    expect(lines[2]).toMatchObject({ ref: "conecta:c-int:2026-12:0", code: "conecta", description: "Conecta: internet gestionado por sede — Sede principal — diciembre de 2026" });
    expect(lines[3]).toMatchObject({ ref: "combo:c-sup:2026-12", code: "combo_internet", description: "Descuento combo con Conecta (10 %) — diciembre de 2026", componentId: "c-sup" });
    expect(totals(lines, S1.itbmsRate)).toEqual({ subtotal: "494.00", discount: "41.50", taxable: "452.50", itbms: "31.68", total: "484.18" });
    expect(fullMonth(S1, 17, 1)).toEqual({ taxable: "452.50", total: "484.18" });
  });

  it("T-R2 the first month is prorated (387.34)", () => {
    const lines = invoiceOf("2026-11");
    expect(lines.map((l) => l.amount)).toEqual(["300.00", "32.00", "63.20", "-33.20"]);
    expect(lines[0]?.description).toBe("Plan Negocio (hasta 15 usuarios) — noviembre de 2026 (prorrateo: 24 de 30 días)");
    expect(lines[1]?.description).toBe("Usuarios adicionales contratados (2 × $20.00) — noviembre de 2026 (prorrateo: 24 de 30 días)");
    expect(lines[2]?.description).toBe("Conecta: internet gestionado por sede — Sede principal — noviembre de 2026 (prorrateo: 24 de 30 días)");
    // prorated lines keep qty 1 and unit = amount
    expect(lines[1]).toMatchObject({ qty: "1", unitPrice: "32.00" });
    expect(totals(lines, S1.itbmsRate)).toMatchObject({ taxable: "362.00", itbms: "25.34", total: "387.34" });
  });

  it("T-R3 contract users within the plan: no usuarios_contratados line", () => {
    const lines = advanceLines({ ...SUP, contractUsers: 10 }, S1, "2026-12");
    expect(lines.map((l) => l.source)).toEqual(["plan"]);
    expect(contractedExtraUsers(S1, 10)).toBe(0);
  });

  it("T-R4 a Conecta-only snapshot bills only Conecta lines and no combo", () => {
    const { supportPlan: _s, extraUserPrice: _e, comboPercent: _c, ...rest } = S1_PT;
    const t = termsOf(rest);
    const lines = advanceLines({ ...INT, sites: ["Sede A", "Sede B"] }, t, "2026-12");
    expect(lines.map((l) => [l.source, l.ref, l.amount])).toEqual([
      ["conecta", "conecta:c-int:2026-12:0", "79.00"],
      ["conecta", "conecta:c-int:2026-12:1", "79.00"],
    ]);
    expect(comboLine([], "10.00", "combo:x:2026-12", "2026-12")).toBeNull();
    expect(contractedExtraUsers(t, 30)).toBe(0);
    expect(fullMonth(t, 0, 2)).toEqual({ taxable: "158.00", total: "169.06" });
  });

  it("T-R5 no lines after the support ended", () => {
    expect(advanceLines({ ...SUP, effectiveEndAt: at("2027-02-21T05:00Z") }, S1, "2027-03")).toEqual([]);
  });

  it("an internet component with no site has no line", () => {
    expect(advanceLines({ ...INT, sites: [] }, S1, "2026-12")).toEqual([]);
  });

  it("missing snapshot parts throw TermsError", () => {
    const { supportPlan: _s, ...noSupport } = S1_PT;
    expect(() => advanceLines(SUP, termsOf(noSupport), "2026-12")).toThrow(TermsError);
    const { internetPlan: _i, ...noInternet } = S1_PT;
    expect(() => advanceLines(INT, termsOf(noInternet), "2026-12")).toThrow(TermsError);
    const { extraUserPrice: _e, ...noExtra } = S1_PT;
    expect(() => advanceLines(SUP, termsOf(noExtra), "2026-12")).toThrow(TermsError);
    expect(() => fullMonth(termsOf(noExtra), 17, 1)).toThrow(TermsError);
  });

  it("T-R10 comboLine uses the quote's single rounding (7.50 % of 375.00 → −28.12)", () => {
    const plan = advanceLines({ ...SUP, contractUsers: 15 }, S1, "2026-12");
    const c = comboLine(plan, "7.50", "combo:c-sup:2026-12", "2026-12");
    expect(c?.amount).toBe("-28.12");
    expect(c?.description).toBe("Descuento combo con Conecta (7.5 %) — diciembre de 2026");
    expect(new Decimal("375.00").add(c?.amount ?? "0").toFixed(2)).toBe("346.88");
  });

  it("comboLine: null percent, zero base or zero percent → null; combo_conteo text; negative base reverses", () => {
    const plan = advanceLines(SUP, S1, "2026-12");
    expect(comboLine(plan, null, "combo:c-sup:2026-12", "2026-12")).toBeNull();
    expect(comboLine(plan, "0.00", "combo:c-sup:2026-12", "2026-12")).toBeNull();
    const conteo: LineDraft = { ref: "conteo:c-sup:2026-11:v1", code: "usuario_adicional", description: "x", qty: "1", unitPrice: "48.00", amount: "48.00", source: "usuarios_conteo", period: "2026-11", componentId: "c-sup", subscriptionId: "sub-1", taxable: true };
    const cc = comboLine([conteo], "10.00", "combo_conteo:c-sup:2026-11:v1", "2026-11");
    expect(cc).toMatchObject({ amount: "-4.80", description: "Descuento combo sobre usuarios adicionales de noviembre de 2026", source: "combo", period: "2026-11" });
    const delta = { ...conteo, amount: "-20.00", unitPrice: "-20.00", ref: "conteo:c-sup:2026-11:v2" };
    expect(comboLine([delta], "10.00", "combo_conteo:c-sup:2026-11:v2", "2026-11")?.amount).toBe("2.00");
  });

  it("T-R9 comboActiveAt: internet in force at the instant", () => {
    const internet = { kind: "internet" as const, startAt: at("2026-11-07T15:00Z"), effectiveEndAt: null };
    expect(comboActiveAt([internet], at("2026-12-01T05:00Z"))).toBe(true);
    expect(comboActiveAt([{ ...internet, effectiveEndAt: at("2026-12-01T05:00Z") }], at("2026-12-01T05:00Z"))).toBe(false);
    expect(comboActiveAt([internet], at("2026-11-07T14:59Z"))).toBe(false);
    expect(comboActiveAt([{ ...internet, kind: "soporte" }], at("2026-12-01T05:00Z"))).toBe(false);
  });

  it("T-R6 installationLine: waived / charged / zero value", () => {
    expect(installationLine(S1, "sub-1")).toBeNull();
    expect(installationLine({ ...S1, installationWaived: false }, "sub-1")).toEqual({
      ref: "instalacion:sub-1",
      code: "instalacion",
      description: "Instalación",
      qty: "1",
      unitPrice: "200.00",
      amount: "200.00",
      source: "instalacion",
      subscriptionId: "sub-1",
      taxable: true,
    });
    expect(installationLine({ ...S1, installationWaived: false, installationValue: "0.00" }, "sub-1")).toBeNull();
    expect(installationLine({ ...S1, installationWaived: false, installationValue: undefined }, "sub-1")).toBeNull();
  });

  it("T-R12 matchesSignedTotal", () => {
    expect(matchesSignedTotal(S1, 17, 1, "484.18")).toBe(true);
    expect(matchesSignedTotal(S1, 17, 1, "484.19")).toBe(true);
    expect(matchesSignedTotal(S1, 17, 1, "504.18")).toBe(false);
  });
});

// ---- T-R11: full month vs the quote formula (inline oracle of services/ventas/src/domain/quote.ts buildQuote) ----
const PLANS = [
  { code: "basico", name: "Básico", price: "150.00", maxUsers: 5 },
  { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15 },
  { code: "empresa", name: "Empresa", price: "550.00", maxUsers: 25 },
] as const;
const qd = (s: string | number) => new Decimal(s);
const qmoney = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

function quoteOracle(plan: { price: string; maxUsers: number }, users: number, extraUserPrice: string, sites: number, sitePrice: string, percent: string | null, rate: string) {
  let supportBase = qd(plan.price);
  const extra = Math.max(0, users - plan.maxUsers);
  if (extra > 0) supportBase = supportBase.add(qd(extraUserPrice).mul(extra));
  let recurringGross = supportBase;
  for (let i = 0; i < sites; i += 1) recurringGross = recurringGross.add(qd(sitePrice));
  const discount = sites > 0 && percent !== null ? supportBase.mul(qd(percent)).div(100) : qd(0);
  const monthlyRecurring = recurringGross.sub(discount);
  const monthlyItbms = monthlyRecurring.mul(qd(rate));
  return { exact: monthlyRecurring, monthlyRecurring: qmoney(monthlyRecurring), monthlyTotal: qmoney(monthlyRecurring.add(monthlyItbms)) };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function snapshot(plan: (typeof PLANS)[number], sites: number, percent: string): PriceTerms {
  return {
    pricedAt: "2026-11-07T15:00:00.000Z",
    currency: "USD",
    itbmsRate: "0.07",
    supportPlan: { code: plan.code, name: plan.name, price: plan.price, maxUsers: plan.maxUsers, visitsIncluded: 1 },
    extraUserPrice: "20.00",
    ...(sites > 0 ? { internetPlan: { code: "conecta", name: "Conecta", pricePerSite: "79.00" }, comboPercent: percent } : {}),
  };
}

describe("T-R11 property: full month = quote formula", () => {
  it("500 seeded random snapshots", () => {
    const rnd = mulberry32(20261107);
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
    let equalTotals = 0;
    for (let i = 0; i < 500; i += 1) {
      const plan = PLANS[int(0, 2)] ?? PLANS[0];
      const users = int(1, 30);
      const sites = int(0, 3);
      const percent = (int(0, 80) * 0.25).toFixed(2);
      const t = termsOf(snapshot(plan, sites, percent));
      const fm = fullMonth(t, users, sites);
      const q = quoteOracle(plan, users, "20.00", sites, "79.00", sites > 0 ? percent : null, "0.07");
      expect(fm.taxable, `case ${i}`).toBe(q.monthlyRecurring);
      expect(qd(fm.total).sub(q.monthlyTotal).abs().lte("0.01"), `case ${i}`).toBe(true);
      if (q.exact.decimalPlaces() <= 2) {
        expect(fm.total, `case ${i}`).toBe(q.monthlyTotal);
        equalTotals += 1;
      }
    }
    expect(equalTotals).toBeGreaterThan(0);
  });

  it("every v2 catalogue case at 10 % has an equal total", () => {
    for (const plan of PLANS) {
      for (let users = 1; users <= 30; users += 1) {
        for (let sites = 0; sites <= 3; sites += 1) {
          const t = termsOf(snapshot(plan, sites, "10.00"));
          const q = quoteOracle(plan, users, "20.00", sites, "79.00", sites > 0 ? "10.00" : null, "0.07");
          expect(fullMonth(t, users, sites)).toEqual({ taxable: q.monthlyRecurring, total: q.monthlyTotal });
          expect(matchesSignedTotal(t, users, sites, q.monthlyTotal)).toBe(true);
        }
      }
    }
  });
});

describe("A2: resold internet link (concession ASEP No. 500)", () => {
  const LINK_PT: PriceTerms = { ...S1_PT, internetLinks: [{ site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Operador Uno" }] };
  const L = termsOf(LINK_PT);
  const TWO: ComponentFacts = { ...INT, sites: ["Sede principal", "Bodega"] };

  it("T-A2-1 termsOf keeps the links only with an internet plan", () => {
    expect(L.links).toEqual([{ site: "Sede principal", price: "65.00", speedMbps: 200, carrier: "Operador Uno" }]);
    expect(S1.links).toEqual([]);
    const { internetPlan: _drop, ...noInternet } = LINK_PT;
    expect(termsOf(noInternet).links).toEqual([]);
  });

  it("T-A2-2 a full month bills the link after its site's Conecta line, outside the combo", () => {
    const sup = advanceLines(SUP, L, "2026-12");
    const int = advanceLines(TWO, L, "2026-12");
    expect(int.map((l) => [l.ref, l.code, l.source, l.amount])).toEqual([
      ["conecta:c-int:2026-12:0", "conecta", "conecta", "79.00"],
      ["enlace:c-int:2026-12:0", "enlace_reventa", "conecta", "65.00"],
      ["conecta:c-int:2026-12:1", "conecta", "conecta", "79.00"],
    ]);
    expect(int[1]!.description).toBe("Enlace de internet (reventa) — Sede principal — 200 Mbps, Operador Uno — diciembre de 2026");
    expect(int[1]!.taxable).toBe(true);
    const combo = comboLine(sup, L.comboPercent, "combo:c-sup:2026-12", "2026-12")!;
    expect(combo.amount).toBe(comboLine(advanceLines(SUP, S1, "2026-12"), S1.comboPercent, "combo:c-sup:2026-12", "2026-12")!.amount);
  });

  it("T-A2-3 the first month prorates the link like the Conecta line", () => {
    const int = advanceLines(INT, L, "2026-11");
    expect(int).toHaveLength(2);
    expect(int[1]!.description).toContain("(prorrateo:");
    expect(int[1]!.qty).toBe("1");
    expect(Number(int[1]!.amount)).toBeLessThan(65);
  });

  it("T-A2-4 fullMonth and matchesSignedTotal include the link (quote: 415 − 10 % + 79 + 65, ITBMS 7 %)", () => {
    expect(fullMonth(L, 17, 1)).toEqual({ taxable: "517.50", total: "553.73" });
    expect(matchesSignedTotal(L, 17, 1, "553.73")).toBe(true);
    expect(matchesSignedTotal(L, 17, 1, "484.18")).toBe(false);
    expect(matchesSignedTotal(S1, 17, 1, "484.18")).toBe(true);
  });
});

describe("A3: other products and services (ADR-0017)", () => {
  const items: NonNullable<PriceTerms["items"]> = [
    { kind: "computadoras", description: "Laptop de 14 pulgadas", qty: 2, unitPrice: "449.99", billing: "unico" },
    { kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" },
    { kind: "proyecto", description: "Cableado de 12 puntos", qty: 1, unitPrice: "600.00", billing: "unico" },
  ];
  const P = termsOf({ ...S1_PT, items });
  const ONLY = termsOf({ pricedAt: S1_PT.pricedAt, currency: "USD", itbmsRate: "0.07", items });
  const PROD: ComponentFacts = { componentId: "c-prod", subscriptionId: "sub-1", kind: "productos", startAt: START, effectiveEndAt: null, contractUsers: 0, sites: [] };

  it("T-A3-1 termsOf keeps the lines at 2 dp; none = []", () => {
    expect(P.items).toHaveLength(3);
    expect(P.items[1]).toEqual({ kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" });
    expect(S1.items).toEqual([]);
  });

  it("T-A3-2 a full month bills the monthly lines only, source productos, qty × unit", () => {
    const lines = advanceLines(PROD, P, "2026-12");
    expect(lines).toEqual([
      {
        ref: "producto:c-prod:2026-12:1",
        code: "producto_licencias",
        description: "Microsoft 365 y licencias: Microsoft 365 Empresa Estándar — diciembre de 2026",
        qty: "10",
        unitPrice: "12.50",
        amount: "125.00",
        source: "productos",
        period: "2026-12",
        componentId: "c-prod",
        subscriptionId: "sub-1",
        taxable: true,
      },
    ]);
  });

  it("T-A3-3 the first month prorates a monthly line (qty 1, unit = amount)", () => {
    const [l] = advanceLines(PROD, P, "2026-11");
    expect(l!.amount).toBe("100.00"); // 125 × 24 / 30
    expect(l!.qty).toBe("1");
    expect(l!.unitPrice).toBe("100.00");
    expect(l!.description).toContain("(prorrateo: 24 de 30 días)");
    expect(advanceLines({ ...PROD, effectiveEndAt: at("2026-12-01T05:00Z") }, P, "2026-12")).toEqual([]);
  });

  it("T-A3-4 the one-time lines, once per subscription, with stable refs", () => {
    const once = oneTimeItemLines(P, "sub-1", "c-prod");
    expect(once.map((l) => [l.ref, l.code, l.qty, l.unitPrice, l.amount, l.source, l.componentId])).toEqual([
      ["producto_unico:sub-1:0", "producto_computadoras", "2", "449.99", "899.98", "productos", "c-prod"],
      ["producto_unico:sub-1:2", "producto_proyecto", "1", "600.00", "600.00", "productos", "c-prod"],
    ]);
    expect(once[0]!.description).toBe("Computadoras: Laptop de 14 pulgadas");
    expect(once[0]!.period).toBeUndefined();
    expect(oneTimeItemLines(S1, "sub-1")).toEqual([]);
  });

  it("T-A3-5 the combo never touches the product lines; fullMonth adds the monthly lines (quote I2: 541.50 → 579.41)", () => {
    expect(itemsMonthly(P).toFixed(2)).toBe("125.00");
    // S1 with 15 users: 375 − 37.50 + 79 + 125 = 541.50; × 1.07 = 579.405 → 579.41
    expect(fullMonth(P, 15, 1)).toEqual({ taxable: "541.50", total: "579.41" });
    expect(matchesSignedTotal(P, 15, 1, "579.41")).toBe(true);
    expect(matchesSignedTotal(P, 15, 1, "445.66")).toBe(false);
    expect(fullMonth(ONLY, 0, 0)).toEqual({ taxable: "125.00", total: "133.75" });
    const sup = advanceLines(SUP, P, "2026-12");
    expect(comboLine(sup, P.comboPercent, "combo:c-sup:2026-12", "2026-12")!.amount).toBe(comboLine(advanceLines(SUP, S1, "2026-12"), S1.comboPercent, "combo:c-sup:2026-12", "2026-12")!.amount);
  });

  it("T-A3-6 one-time only: no monthly line, fullMonth 0 (signed monthly total 0.00)", () => {
    const once = termsOf({ pricedAt: S1_PT.pricedAt, currency: "USD", itbmsRate: "0.07", items: [items[0]!] });
    expect(advanceLines(PROD, once, "2026-12")).toEqual([]);
    expect(matchesSignedTotal(once, 0, 0, "0.00")).toBe(true);
  });
});
