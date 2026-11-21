import { describe, expect, it } from "vitest";

import { DEFAULT_BILLING, ITEM_KIND_LABEL, ITEM_KINDS, itemLines, itemMissing, newItem } from "./quote-items";

describe("quote items (A3)", () => {
  it("six kinds with the labels of @vijor/events", () => {
    expect([...ITEM_KINDS]).toEqual(["computadoras", "impresoras", "redes", "camaras", "licencias", "proyecto"]);
    expect(ITEM_KINDS.map((k) => ITEM_KIND_LABEL[k])).toEqual(["Computadoras", "Impresoras", "Redes y wifi", "Cámaras", "Microsoft 365 y licencias", "Trabajo o proyecto"]);
    expect(DEFAULT_BILLING.licencias).toBe("mensual");
    expect(DEFAULT_BILLING.computadoras).toBe("unico");
  });

  it("a new line starts with quantity 1 and needs a description and a price", () => {
    const i = newItem(1, "camaras");
    expect(i).toEqual({ key: 1, kind: "camaras", description: "", qty: "1", price: "", billing: "unico" });
    expect(itemMissing(i)).toEqual(["descripción", "precio unitario"]);
    expect(itemLines([i])).toEqual([]);
  });

  it("refuses a zero or fractional quantity and a malformed or zero price", () => {
    const ok = { ...newItem(1, "redes"), description: "Punto de acceso wifi", price: "120" };
    expect(itemMissing(ok)).toEqual([]);
    expect(itemMissing({ ...ok, qty: "0" })).toEqual(["cantidad"]);
    expect(itemMissing({ ...ok, qty: "1.5" })).toEqual(["cantidad"]);
    expect(itemMissing({ ...ok, price: "0" })).toEqual(["precio unitario"]);
    expect(itemMissing({ ...ok, price: "12.345" })).toEqual(["precio unitario"]);
    expect(itemMissing({ ...ok, description: "   " })).toEqual(["descripción"]);
  });

  it("sends only complete lines, trimmed, with a numeric quantity", () => {
    const lines = itemLines([
      { ...newItem(1, "licencias"), description: " Microsoft 365 Empresa Estándar ", qty: "10", price: "12.50" },
      newItem(2, "proyecto"),
    ]);
    expect(lines).toEqual([{ kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" }]);
  });
});
