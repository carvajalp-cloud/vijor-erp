import { describe, expect, it } from "vitest";

import type { SourceDoc } from "./roles.js";
import { draftExpense } from "./rules.js";

type Gasto = Extract<SourceDoc, { kind: "gasto" }>;
const gasto = (o: Partial<Gasto> = {}): Gasto => ({
  kind: "gasto",
  key: "gasto:1",
  sourceId: "00000000-0000-7000-8000-000000000001",
  number: "F-123",
  supplierName: "Ferretería Central",
  at: new Date("2026-12-03T17:00:00Z"),
  simulated: false,
  category: "gasto_costo_equipos",
  paidWith: "tarjeta_por_pagar",
  description: "2 access points",
  subtotal: "200.00",
  itbms: "14.00",
  total: "214.00",
  ...o,
});

describe("draftExpense (Gastos)", () => {
  it("debits the category and the ITBMS paid, credits how it was paid", () => {
    const r = draftExpense(gasto());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const lines = r.draft.lines.map((l) => [l.role, l.debit, l.credit]);
    expect(lines).toEqual(
      expect.arrayContaining([
        ["gasto_costo_equipos", "200.00", "0.00"],
        ["itbms_compras", "14.00", "0.00"],
        ["tarjeta_por_pagar", "0.00", "214.00"],
      ]),
    );
    expect(lines).toHaveLength(3);
    expect(r.draft.memo).toContain("Ferretería Central");
  });

  it("drops the ITBMS line when there is none", () => {
    const r = draftExpense(gasto({ subtotal: "50.00", itbms: "0.00", total: "50.00", paidWith: "caja_efectivo" }));
    expect(r.ok && r.draft.lines.map((l) => l.role)).toEqual(expect.arrayContaining(["gasto_costo_equipos", "caja_efectivo"]));
    expect(r.ok && r.draft.lines).toHaveLength(2);
  });

  it("refuses amounts that do not add up", () => {
    const r = draftExpense(gasto({ subtotal: "200.00", itbms: "14.00", total: "215.00" }));
    expect(r).toMatchObject({ ok: false, code: "datos_invalidos" });
  });
});
