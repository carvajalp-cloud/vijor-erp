import { describe, expect, it } from "vitest";

import { type AddonSnapshot, EXTRA_VISIT_MIN_ANSWER_MIN, type ItemRequest, type QuoteRequest, buildQuote, extraVisitAcceptBy, itemsOf, priceTermsOf, quoteSplit } from "./quote.js";

const negocio = { code: "negocio", name: "Negocio", type: "soporte" as const, price: "375.00", maxUsers: 15, visitsIncluded: 1, itbmsRate: "0.07" };
const conecta = { code: "conecta", name: "Conecta: internet gestionado por sede", type: "internet" as const, price: "79.00", maxUsers: 0, visitsIncluded: 0, itbmsRate: "0.07" };
const extraUser: AddonSnapshot = { code: "usuario_adicional", name: "Usuario adicional", price: "20.00", billing: "mensual" };
const extraVisit: AddonSnapshot = { code: "visita_adicional", name: "Visita adicional en sitio", price: "40.00", billing: "unico" };
const promoFree = { code: "instalacion_gratis", kind: "instalacion_gratis" as const, available: true, fallbackPrice: "200.00" };
const promoGone = { ...promoFree, available: false };
const combo = { code: "combo_internet", kind: "combo_internet" as const, percent: "10.00", active: true };
const pricedAt = new Date("2026-11-07T15:00:00.000Z");

describe("buildQuote", () => {
  it("Q1 prices the Negocio plan with ITBMS 7 %", () => {
    const q = buildQuote({ supportPlan: negocio, users: 15 });
    expect(q.lines).toHaveLength(1);
    expect(q.monthlyRecurring).toBe("375.00");
    expect(q.itbms).toBe("26.25");
    expect(q.monthlyTotal).toBe("401.25");
    expect(q.total).toBe("401.25");
  });

  it("Q2 adds the extra-user price per user above the plan", () => {
    const q = buildQuote({ supportPlan: negocio, users: 18, extraUserAddon: extraUser });
    expect(q.lines[1]).toEqual({ code: "usuario_adicional", qty: 3, unitPrice: "20.00", lineTotal: "60.00", description: "Usuario adicional (3 × 20.00)", recurring: true });
    expect(q.monthlyRecurring).toBe("435.00");
    expect(q.monthlyTotal).toBe("465.45");
  });

  it("Q3 applies the 10 % combo to the support plan only when Conecta is quoted", () => {
    const base: QuoteRequest = { supportPlan: negocio, users: 15, comboRule: combo };
    expect(buildQuote(base).discount).toBe("0.00");
    const q = buildQuote({ ...base, internetPlan: conecta, internetSites: ["Sede principal"] });
    expect(q.discount).toBe("37.50");
    expect(q.discountPercent).toBe("10.00");
    expect(q.monthlyRecurring).toBe("416.50"); // 375 + 79 − 37.50
    expect(q.monthlyTotal).toBe("445.66");
    expect(q.lines[1]!.description).toBe("Conecta: internet gestionado por sede — Sede principal");
  });

  it("Q4 installation is free while the promotion is available, the fallback price afterwards, and is a one-time line", () => {
    const free = buildQuote({ supportPlan: negocio, installationPromo: promoFree });
    expect(free.oneTime).toBe("0.00");
    expect(free.promoApplied).toBe("instalacion_gratis");
    expect(free.total).toBe("401.25");
    const paid = buildQuote({ supportPlan: negocio, installationPromo: promoGone });
    expect(paid.oneTime).toBe("200.00");
    expect(paid.promoApplied).toBeUndefined();
    expect(paid.total).toBe("615.25"); // (375 + 200) × 1.07
    expect(paid.monthlyTotal).toBe("401.25");
  });

  it("Q5 quotes Conecta alone, one line per site", () => {
    const q = buildQuote({ internetPlan: conecta, internetSites: ["Sede A", "Sede B"] });
    expect(q.lines.map((l) => l.description)).toEqual(["Conecta: internet gestionado por sede — Sede A", "Conecta: internet gestionado por sede — Sede B"]);
    expect(q.monthlyRecurring).toBe("158.00");
    expect(q.monthlyTotal).toBe("169.06");
  });

  it("Q6 quotes an extra visit alone as a one-time line", () => {
    const q = buildQuote({ addons: [{ addon: extraVisit, qty: 1, note: "ticket TK-2026-0042, viernes, 13 de noviembre de 2026" }], itbmsRate: "0.07" });
    expect(q.lines).toEqual([
      { code: "visita_adicional", description: "Visita adicional en sitio — ticket TK-2026-0042, viernes, 13 de noviembre de 2026", qty: 1, unitPrice: "40.00", lineTotal: "40.00", recurring: false },
    ]);
    expect(q).toMatchObject({ subtotal: "40.00", discount: "0.00", itbms: "2.80", total: "42.80", monthlyRecurring: "0.00", monthlyTotal: "0.00", oneTime: "40.00" });
  });

  it("Q7 a plan with an extra-visit add-on keeps the monthly fee and adds a one-time amount", () => {
    const q = buildQuote({ supportPlan: negocio, addons: [{ addon: extraVisit, qty: 1 }] });
    expect(q.monthlyRecurring).toBe("375.00");
    expect(q.oneTime).toBe("40.00");
    expect(q.total).toBe("444.05");
    expect(q.monthlyTotal).toBe("401.25");
    expect(q.lines[1]!.description).toBe("Visita adicional en sitio");
  });

  it("Q8 one-time add-ons never enter the combo base", () => {
    const q = buildQuote({ supportPlan: negocio, internetPlan: conecta, internetSites: ["Sede principal"], comboRule: combo, addons: [{ addon: extraVisit, qty: 1 }] });
    expect(q.discount).toBe("37.50");
  });

  it("Q9 a monthly add-on is a recurring line", () => {
    const q = buildQuote({ supportPlan: negocio, addons: [{ addon: extraUser, qty: 2 }] });
    expect(q.lines[1]!.recurring).toBe(true);
    expect(q.monthlyRecurring).toBe("415.00");
  });

  it("Q10 rejects impossible requests", () => {
    expect(() => buildQuote({})).toThrow();
    expect(() => buildQuote({ addons: [{ addon: extraVisit, qty: 0 }] })).toThrow("a quote needs a support plan, an internet plan, an add-on or a product line");
    expect(() => buildQuote({ supportPlan: negocio, users: 20 })).toThrow(/usuario_adicional/);
    expect(() => buildQuote({ internetPlan: conecta, internetSites: [] })).toThrow(/site/);
    expect(() => buildQuote({ supportPlan: negocio, users: 0 })).toThrow(/users/);
  });

  it("Q11 rounds half-up at the cent", () => {
    const q = buildQuote({ supportPlan: { ...negocio, price: "100.05" } });
    expect(q.itbms).toBe("7.00"); // 7.0035 → 7.00
    const q2 = buildQuote({ supportPlan: { ...negocio, price: "100.07" } });
    expect(q2.itbms).toBe("7.00"); // 7.0049 → 7.00
    const q3 = buildQuote({ supportPlan: { ...negocio, price: "100.08" } });
    expect(q3.itbms).toBe("7.01"); // 7.0056 → 7.01
  });

  it("uses the request rate when there is no plan, and the plan's rate otherwise", () => {
    expect(buildQuote({ addons: [{ addon: extraVisit, qty: 1 }], itbmsRate: "0.10" }).itbms).toBe("4.00");
    expect(buildQuote({ addons: [{ addon: extraVisit, qty: 1 }] }).itbms).toBe("2.80");
    expect(buildQuote({ supportPlan: negocio, itbmsRate: "0.10" }).itbms).toBe("26.25");
  });
});

describe("priceTermsOf", () => {
  it("Q12 snapshots every price a signed contract keeps", () => {
    const req: QuoteRequest = { supportPlan: negocio, users: 15, extraUserAddon: extraUser, internetPlan: conecta, internetSites: ["Sede principal"], comboRule: combo, installationPromo: promoFree };
    expect(priceTermsOf(req, { pricedAt, extraVisitAddon: extraVisit, slaCredit: { percent: "10.00", capPercent: "100.00" } })).toEqual({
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
    });
  });

  it("Q13 a monthly add-on is never the extra-visit price; a Conecta-only quote keeps the SLA rule but has no support plan", () => {
    const t = priceTermsOf({ supportPlan: negocio }, { pricedAt, extraVisitAddon: extraUser });
    expect(t).not.toHaveProperty("extraVisitPrice");
    expect(t).not.toHaveProperty("comboPercent");
    const c = priceTermsOf({ internetPlan: conecta, internetSites: ["Sede A"] }, { pricedAt, slaCredit: { percent: "10.00", capPercent: null } });
    expect(c.slaCreditPercent).toBe("10.00");
    expect(c).not.toHaveProperty("slaCreditCapPercent");
    expect(c).not.toHaveProperty("supportPlan");
    expect(c.internetPlan?.pricePerSite).toBe("79.00");
  });

  it("takes the request rate for a quote without a plan", () => {
    expect(priceTermsOf({ itbmsRate: "0.10" }, { pricedAt }).itbmsRate).toBe("0.10");
    expect(priceTermsOf({}, { pricedAt }).itbmsRate).toBe("0.07");
    expect(priceTermsOf({ supportPlan: negocio, installationPromo: promoGone }, { pricedAt })).toMatchObject({ installationValue: "200.00", installationWaived: false });
  });
});

describe("extraVisitAcceptBy", () => {
  it("AB1 the lead time before the start", () => {
    expect(extraVisitAcceptBy(new Date("2026-11-13T13:00:00Z"), new Date("2026-11-12T20:00:00Z"), 120).toISOString()).toBe("2026-11-13T11:00:00.000Z");
  });
  it("AB2 at least 60 minutes after the quote is sent", () => {
    expect(EXTRA_VISIT_MIN_ANSWER_MIN).toBe(60);
    expect(extraVisitAcceptBy(new Date("2026-11-13T19:00:00Z"), new Date("2026-11-13T16:30:00Z"), 120).toISOString()).toBe("2026-11-13T17:30:00.000Z");
  });
  it("AB3 never after the start", () => {
    expect(extraVisitAcceptBy(new Date("2026-11-13T19:00:00Z"), new Date("2026-11-13T18:30:00Z"), 120).toISOString()).toBe("2026-11-13T19:00:00.000Z");
  });
  it("AB4 a zero lead time means the start", () => {
    expect(extraVisitAcceptBy(new Date("2026-11-13T13:00:00Z"), new Date("2026-11-12T20:00:00Z"), 0).toISOString()).toBe("2026-11-13T13:00:00.000Z");
  });
});

describe("A2: resold internet link per Conecta site", () => {
  const linkAddon = { code: "enlace_reventa", name: "Enlace de internet (reventa)" };
  const link = { site: "Sede principal", monthlyPrice: "65", speedMbps: 200, carrier: "Operador Uno" };
  const base: QuoteRequest = { supportPlan: negocio, users: 15, comboRule: combo, internetPlan: conecta, internetSites: ["Sede principal"], linkAddon };

  it("L1 adds a monthly line right after its site's Conecta line, with the sales price, speed and carrier", () => {
    const q = buildQuote({ ...base, internetLinks: [link] });
    expect(q.lines.map((l) => l.code)).toEqual(["negocio", "conecta", "enlace_reventa"]);
    expect(q.lines[2]).toEqual({ code: "enlace_reventa", description: "Enlace de internet (reventa) — Sede principal — 200 Mbps, Operador Uno", qty: 1, unitPrice: "65.00", lineTotal: "65.00", recurring: true });
  });

  it("L2 the combo stays 10 % of the support plan only (the link gets no discount); totals and ITBMS include the link", () => {
    const without = buildQuote(base);
    const q = buildQuote({ ...base, internetLinks: [link] });
    expect(q.discount).toBe(without.discount);
    expect(q.discount).toBe("37.50");
    expect(q.subtotal).toBe("519.00"); // 375 + 79 + 65
    expect(q.monthlyRecurring).toBe("481.50");
    expect(q.itbms).toBe("33.71"); // 481.50 × 7 % = 33.705
    expect(q.monthlyTotal).toBe("515.21");
    expect(q.total).toBe("515.21");
  });

  it("L3 Conecta-only with links on some sites: own-link sites get no link line", () => {
    const q = buildQuote({ internetPlan: conecta, internetSites: ["Sede A", "Sede B"], linkAddon, internetLinks: [{ ...link, site: "Sede B", monthlyPrice: "120.50" }] });
    expect(q.lines.map((l) => `${l.code}:${l.lineTotal}`)).toEqual(["conecta:79.00", "conecta:79.00", "enlace_reventa:120.50"]);
    expect(q.discount).toBe("0.00");
    expect(q.monthlyRecurring).toBe("278.50");
  });

  it("L4 refuses a link without a Conecta site, for an unknown or repeated site, without price, speed, carrier or catalogue add-on", () => {
    expect(() => buildQuote({ supportPlan: negocio, linkAddon, internetLinks: [link] })).toThrow(/Conecta site/);
    expect(() => buildQuote({ ...base, internetLinks: [{ ...link, site: "Otra" }] })).toThrow(/not a Conecta site/);
    expect(() => buildQuote({ ...base, internetLinks: [link, link] })).toThrow(/one resold link per site/);
    expect(() => buildQuote({ ...base, internetLinks: [{ ...link, monthlyPrice: "0.00" }] })).toThrow(/price/);
    expect(() => buildQuote({ ...base, internetLinks: [{ ...link, monthlyPrice: "abc" }] })).toThrow(/price/);
    expect(() => buildQuote({ ...base, internetLinks: [{ ...link, speedMbps: 0 }] })).toThrow(/speed/);
    expect(() => buildQuote({ ...base, internetLinks: [{ ...link, carrier: "  " }] })).toThrow(/carrier/);
    expect(() => buildQuote({ ...base, linkAddon: undefined, internetLinks: [link] })).toThrow(/enlace_reventa/);
  });

  it("L5 priceTermsOf keeps the links (2 dp, trimmed carrier) and the combo percent; none without links", () => {
    const t = priceTermsOf({ ...base, internetLinks: [{ ...link, carrier: " Operador Uno " }] }, { pricedAt });
    expect(t.internetLinks).toEqual([{ site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Operador Uno" }]);
    expect(t.comboPercent).toBe("10.00");
    expect(priceTermsOf(base, { pricedAt }).internetLinks).toBeUndefined();
  });
});

describe("A3: other products and services", () => {
  const laptop: ItemRequest = { kind: "computadoras", description: " Laptop de 14 pulgadas ", qty: 2, unitPrice: "449.99", billing: "unico" };
  const m365: ItemRequest = { kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.5", billing: "mensual" };

  it("I1 a quote may contain only product lines: one-time and monthly apart, ITBMS from the given rate, no combo", () => {
    const q = buildQuote({ items: [laptop, m365], itbmsRate: "0.07", comboRule: combo });
    expect(q.lines).toEqual([
      { code: "producto_computadoras", description: "Computadoras: Laptop de 14 pulgadas", qty: 2, unitPrice: "449.99", lineTotal: "899.98", recurring: false },
      { code: "producto_licencias", description: "Microsoft 365 y licencias: Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", lineTotal: "125.00", recurring: true },
    ]);
    expect(q.discount).toBe("0.00");
    expect(q.oneTime).toBe("899.98");
    expect(q.monthlyRecurring).toBe("125.00");
    expect(q.monthlyTotal).toBe("133.75");
    expect(q.itbms).toBe("71.75"); // (899.98 + 125) × 0.07 = 71.7486
    expect(q.total).toBe("1096.73");
  });

  it("I2 the combo stays on the support plan only, never on the product lines", () => {
    const q = buildQuote({ supportPlan: negocio, internetPlan: conecta, internetSites: ["Sede principal"], comboRule: combo, items: [m365] });
    expect(q.discount).toBe("37.50");
    expect(q.monthlyRecurring).toBe("541.50"); // 375 + 79 + 125 − 37.50
    expect(q.lines.map((l) => l.code)).toEqual(["negocio", "conecta", "producto_licencias"]);
  });

  it("I3 product lines go after the add-ons and before the installation", () => {
    const q = buildQuote({ supportPlan: negocio, addons: [{ addon: extraVisit, qty: 1 }], installationPromo: promoGone, items: [laptop] });
    expect(q.lines.map((l) => l.code)).toEqual(["negocio", "visita_adicional", "producto_computadoras", "instalacion"]);
    expect(q.oneTime).toBe("1139.98"); // 40 + 899.98 + 200
  });

  it("I4 refuses an empty description, a zero or fractional quantity, a zero or malformed price, an unknown kind and more than 50 lines", () => {
    const bad = (x: Partial<ItemRequest>) => () => buildQuote({ items: [{ ...laptop, ...x }], itbmsRate: "0.07" });
    expect(bad({ description: "   " })).toThrow("every product line needs a description");
    expect(bad({ qty: 0 })).toThrow("whole number above 0");
    expect(bad({ qty: 1.5 })).toThrow("whole number above 0");
    expect(bad({ unitPrice: "0.00" })).toThrow("unit price above 0");
    expect(bad({ unitPrice: "12.345" })).toThrow("unit price above 0");
    expect(bad({ kind: "telefonos" as ItemRequest["kind"] })).toThrow("unknown product kind");
    expect(bad({ billing: "anual" as ItemRequest["billing"] })).toThrow("billed once or monthly");
    expect(() => buildQuote({ items: Array.from({ length: 51 }, () => laptop), itbmsRate: "0.07" })).toThrow("at most 50");
  });

  it("I5 priceTermsOf keeps the lines (trimmed, 2 dp) and the items-only rate", () => {
    const t = priceTermsOf({ items: [laptop, m365], itbmsRate: "0.07" }, { pricedAt });
    expect(t.itbmsRate).toBe("0.07");
    expect(t.supportPlan).toBeUndefined();
    expect(t.internetPlan).toBeUndefined();
    expect(t.comboPercent).toBeUndefined();
    expect(t.items).toEqual([
      { kind: "computadoras", description: "Laptop de 14 pulgadas", qty: 2, unitPrice: "449.99", billing: "unico" },
      { kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" },
    ]);
    expect(priceTermsOf({ supportPlan: negocio }, { pricedAt }).items).toBeUndefined();
    expect(itemsOf(t).oneTime).toHaveLength(1);
    expect(itemsOf(t).monthly).toHaveLength(1);
    expect(itemsOf(null).all).toEqual([]);
  });

  it("I6 quoteSplit: one-time and monthly with their ITBMS add up to the stored totals, also for a quote stored before A3", () => {
    const q = buildQuote({ supportPlan: negocio, internetPlan: conecta, internetSites: ["Sede principal"], comboRule: combo, installationPromo: promoGone, items: [laptop, m365] });
    const s = quoteSplit(q);
    expect(s.monthly).toEqual({ subtotal: "541.50", itbms: "37.91", total: "579.41" });
    expect(s.oneTime.subtotal).toBe("1099.98");
    expect((Number(s.oneTime.total) + Number(s.monthly.total)).toFixed(2)).toBe(q.total);
    expect((Number(s.oneTime.itbms) + Number(s.monthly.itbms)).toFixed(2)).toBe(q.itbms);
    // pre-A3 stored row (Negocio + paid installation): the same numbers as the Phase-2 quote Q4
    const old = quoteSplit({ lines: [{ lineTotal: "375.00", recurring: true }, { lineTotal: "200.00", recurring: false }], discount: "0.00", total: "615.25", monthlyTotal: "401.25" });
    expect(old).toEqual({ oneTime: { subtotal: "200.00", itbms: "14.00", total: "214.00" }, monthly: { subtotal: "375.00", itbms: "26.25", total: "401.25" } });
  });
});

describe("Sin ITBMS", () => {
  it("rate 0 even with a plan; totals equal the taxable base", async () => {
    const { buildQuote, rateOf } = await import("./quote.js");
    const req = { items: [{ kind: "proyecto" as const, description: "Cableado", qty: 2, unitPrice: "50.00", billing: "unico" as const }], itbmsRate: "0.07", withoutItbms: true };
    const t = buildQuote(req);
    expect(t.itbms).toBe("0.00");
    expect(t.total).toBe("100.00");
    expect(rateOf(req)).toBe("0.00");
    expect(rateOf({ ...req, withoutItbms: false })).toBe("0.07");
  });
});
