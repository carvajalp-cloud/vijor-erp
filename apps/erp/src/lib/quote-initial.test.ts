import { describe, expect, it } from "vitest";

import { initialItems, toQuoteInitial } from "./quote-items";

describe("toQuoteInitial (Duplicar)", () => {
  it("keeps what a quote asked and drops junk", () => {
    const i = toQuoteInitial({
      supportPlanCode: "negocio",
      users: 12,
      internetSites: ["Sede principal", 7],
      internetLinks: [{ site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Tigo" }, "x"],
      items: [{ kind: "camaras", description: "Cámara 4 MP instalada", qty: 4, unitPrice: "120.00", billing: "unico" }, null],
      includeInstallation: false,
    });
    expect(i).toEqual({
      supportPlanCode: "negocio",
      users: 12,
      internetSites: ["Sede principal"],
      internetLinks: [{ site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Tigo" }],
      items: [{ kind: "camaras", description: "Cámara 4 MP instalada", qty: 4, unitPrice: "120.00", billing: "unico" }],
      includeInstallation: false,
    });
  });

  it("is undefined for a missing request", () => {
    expect(toQuoteInitial(null)).toBeUndefined();
  });
});

describe("initialItems", () => {
  it("turns lines into editable drafts with fresh keys and skips unknown kinds", () => {
    let k = 0;
    const items = initialItems(
      { items: [{ kind: "licencias", description: "M365 Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" }, { kind: "otra", description: "x", qty: 1, unitPrice: "1", billing: "unico" }] },
      () => ++k,
    );
    expect(items).toEqual([{ key: 1, kind: "licencias", description: "M365 Estándar", qty: "10", price: "12.50", billing: "mensual" }]);
  });
});
