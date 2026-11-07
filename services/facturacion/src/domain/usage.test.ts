import { describe, expect, it } from "vitest";

import { countedUsersLine, extraVisitBillable, extraVisitLine, userArrears, userArrearsDelta, type ExtraVisitFacts } from "./usage.js";

const at = (s: string) => new Date(s);

describe("userArrears (§5.5)", () => {
  const base = { extraUserPrice: "20.00" };
  it("20 counted, 17 contracted, plan 15, full month → 3 × 20.00", () => {
    expect(userArrears({ ...base, counted: 20, contractUsers: 17, maxUsers: 15, served: 31, daysInPeriod: 31 })).toEqual({ qty: 3, amount: "60.00" });
  });
  it("16 counted under 17 contracted → nothing", () => {
    expect(userArrears({ ...base, counted: 16, contractUsers: 17, maxUsers: 15, served: 31, daysInPeriod: 31 })).toEqual({ qty: 0, amount: "0.00" });
  });
  it("18 counted, 10 contracted, plan 15 → over the plan", () => {
    expect(userArrears({ ...base, counted: 18, contractUsers: 10, maxUsers: 15, served: 30, daysInPeriod: 30 })).toEqual({ qty: 3, amount: "60.00" });
  });
  it("prorated by served days (24 of 30)", () => {
    expect(userArrears({ ...base, counted: 20, contractUsers: 17, maxUsers: 15, served: 24, daysInPeriod: 30 })).toEqual({ qty: 3, amount: "48.00" });
  });
  it("exactly at the plan → nothing", () => {
    expect(userArrears({ ...base, counted: 25, contractUsers: 25, maxUsers: 25, served: 30, daysInPeriod: 30 })).toEqual({ qty: 0, amount: "0.00" });
  });
});

describe("userArrearsDelta", () => {
  it("new − billed", () => {
    expect(userArrearsDelta(null, "60.00")).toBe("60.00");
    expect(userArrearsDelta("60.00", "60.00")).toBe("0.00");
    expect(userArrearsDelta("60.00", "40.00")).toBe("-20.00");
  });
});

describe("countedUsersLine", () => {
  const x = { componentId: "c-sup", subscriptionId: "sub-1", period: "2026-11", version: 1, qty: 3, extraUserPrice: "20.00", amount: "48.00", served: 24, daysInPeriod: 30, delta: false };
  it("first billing of a prorated period", () => {
    expect(countedUsersLine(x)).toEqual({
      ref: "conteo:c-sup:2026-11:v1",
      code: "usuario_adicional",
      description: "Usuarios adicionales según el conteo de equipos de noviembre de 2026 (3 × $20.00) (prorrateo: 24 de 30 días)",
      qty: "1",
      unitPrice: "48.00",
      amount: "48.00",
      source: "usuarios_conteo",
      period: "2026-11",
      componentId: "c-sup",
      subscriptionId: "sub-1",
      taxable: true,
    });
  });
  it("a whole month keeps qty × unit", () => {
    expect(countedUsersLine({ ...x, served: 30, amount: "60.00" })).toMatchObject({ qty: "3", unitPrice: "20.00", amount: "60.00", description: "Usuarios adicionales según el conteo de equipos de noviembre de 2026 (3 × $20.00)" });
  });
  it("a delta has the adjustment text and may be negative", () => {
    expect(countedUsersLine({ ...x, version: 2, delta: true, amount: "-20.00", served: 30 })).toMatchObject({ ref: "conteo:c-sup:2026-11:v2", description: "Ajuste del conteo de equipos de noviembre de 2026", qty: "1", unitPrice: "-20.00", amount: "-20.00" });
  });
  it("0.00 → no line", () => {
    expect(countedUsersLine({ ...x, amount: "0.00" })).toBeNull();
  });
});

describe("extraVisitBillable — the 32-row truth table", () => {
  const T = at("2026-12-10T15:00Z");
  const rows: { facts: ExtraVisitFacts; expected: boolean; name: string }[] = [];
  for (let mask = 0; mask < 32; mask += 1) {
    const accepted = (mask & 1) !== 0;
    const checkedOut = (mask & 2) !== 0;
    const voided = (mask & 4) !== 0;
    const billable = (mask & 8) !== 0;
    const priced = (mask & 16) !== 0;
    rows.push({
      name: `accepted=${accepted} checkedOut=${checkedOut} voided=${voided} billableExtra=${billable} price=${priced}`,
      facts: { acceptedAt: accepted ? T : null, checkedOutAt: checkedOut ? T : null, voidedAt: voided ? T : null, billableExtra: billable, price: priced ? "40.00" : null },
      expected: accepted && checkedOut && !voided && billable && priced,
    });
  }
  it.each(rows)("$name", ({ facts, expected }) => {
    expect(extraVisitBillable(facts)).toBe(expected);
  });
  it("billableExtra null is not billable", () => {
    expect(extraVisitBillable({ acceptedAt: T, checkedOutAt: T, voidedAt: null, billableExtra: null, price: "40.00" })).toBe(false);
  });
  it("only one row of 32 bills", () => {
    expect(rows.filter((r) => r.expected)).toHaveLength(1);
  });
});

describe("extraVisitLine", () => {
  it("period and date are the Panamá date of the checkout", () => {
    expect(extraVisitLine({ visitId: "v-1", ticketNumber: "TK-2026-0042", checkedOutAt: at("2026-12-01T03:00Z"), price: "40", componentId: "c-sup", subscriptionId: "sub-1" })).toEqual({
      ref: "visita:v-1",
      code: "visita_adicional",
      description: "Visita adicional en sitio — ticket TK-2026-0042, 30 de noviembre de 2026",
      qty: "1",
      unitPrice: "40.00",
      amount: "40.00",
      source: "visita_extra",
      period: "2026-11",
      componentId: "c-sup",
      subscriptionId: "sub-1",
      taxable: true,
    });
  });
});
