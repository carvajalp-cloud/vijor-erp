import { describe, expect, it } from "vitest";

import { type QuoteRequest, buildQuote } from "./quote.js";

const negocio = { code: "negocio", name: "Negocio", type: "soporte" as const, price: "300.00", maxUsers: 15, visitsIncluded: 2, itbmsRate: "0.07" };
const conecta = { code: "conecta", name: "Conecta", type: "internet" as const, price: "79.00", maxUsers: 0, visitsIncluded: 0, itbmsRate: "0.07" };
const extraUser = { code: "usuario_adicional", name: "Usuario adicional", price: "15.00" };
const promoFree = { code: "instalacion_gratis", kind: "instalacion_gratis" as const, available: true, fallbackPrice: "200.00" };
const promoGone = { ...promoFree, available: false };
const combo = { code: "combo_internet", kind: "combo_internet" as const, percent: "10.00", active: true };

describe("buildQuote", () => {
  it("prices the Negocio plan with ITBMS 7 %", () => {
    const q = buildQuote({ supportPlan: negocio, users: 15 });
    expect(q.lines).toHaveLength(1);
    expect(q.monthlyRecurring).toBe("300.00");
    expect(q.itbms).toBe("21.00");
    expect(q.monthlyTotal).toBe("321.00");
    expect(q.total).toBe("321.00");
  });

  it("adds $15 per user above the plan", () => {
    const q = buildQuote({ supportPlan: negocio, users: 18, extraUserAddon: extraUser });
    expect(q.lines[1]).toMatchObject({ code: "usuario_adicional", qty: 3, lineTotal: "45.00" });
    expect(q.monthlyRecurring).toBe("345.00");
    expect(q.monthlyTotal).toBe("369.15");
  });

  it("applies the 10 % combo to the support plan only when internet is quoted", () => {
    const base: QuoteRequest = { supportPlan: negocio, users: 15, comboRule: combo };
    expect(buildQuote(base).discount).toBe("0.00");
    const q = buildQuote({ ...base, internetPlan: conecta, internetSites: ["Sede principal"] });
    expect(q.discount).toBe("30.00");
    expect(q.discountPercent).toBe("10.00");
    expect(q.monthlyRecurring).toBe("349.00"); // 300 + 79 − 30
    expect(q.monthlyTotal).toBe("373.43");
  });

  it("installation is free while the promotion is available, $200 afterwards, and is a one-time line", () => {
    const free = buildQuote({ supportPlan: negocio, installationPromo: promoFree });
    expect(free.oneTime).toBe("0.00");
    expect(free.promoApplied).toBe("instalacion_gratis");
    expect(free.total).toBe("321.00");
    const paid = buildQuote({ supportPlan: negocio, installationPromo: promoGone });
    expect(paid.oneTime).toBe("200.00");
    expect(paid.promoApplied).toBeUndefined();
    expect(paid.total).toBe("535.00"); // (300 + 200) × 1.07
    expect(paid.monthlyTotal).toBe("321.00");
  });

  it("quotes internet alone, one line per site", () => {
    const q = buildQuote({ internetPlan: conecta, internetSites: ["Sede A", "Sede B"] });
    expect(q.lines).toHaveLength(2);
    expect(q.monthlyRecurring).toBe("158.00");
    expect(q.monthlyTotal).toBe("169.06");
  });

  it("rejects impossible requests", () => {
    expect(() => buildQuote({})).toThrow();
    expect(() => buildQuote({ supportPlan: negocio, users: 20 })).toThrow(/usuario_adicional/);
    expect(() => buildQuote({ internetPlan: conecta, internetSites: [] })).toThrow(/site/);
  });

  it("rounds half-up at the cent", () => {
    const q = buildQuote({ supportPlan: { ...negocio, price: "100.05" } });
    expect(q.itbms).toBe("7.00"); // 7.0035 → 7.00
    const q2 = buildQuote({ supportPlan: { ...negocio, price: "100.07" } });
    expect(q2.itbms).toBe("7.00"); // 7.0049 → 7.00
    const q3 = buildQuote({ supportPlan: { ...negocio, price: "100.08" } });
    expect(q3.itbms).toBe("7.01"); // 7.0056 → 7.01
  });
});
