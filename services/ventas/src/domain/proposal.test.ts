import { describe, expect, it } from "vitest";

import { computeProposal, formatProposalNumber, nextStatus, priceForMargin, ProposalError, validUntil } from "./proposal.js";

describe("computeProposal", () => {
  it("sums lines, ITBMS on taxable lines only, cost and margin", () => {
    const t = computeProposal([
      { kind: "equipo", description: " FortiGate 40F ", sku: " FG-40F ", qty: 1, unitCost: "450", unitPrice: "620.50" },
      { kind: "licencia", description: "M365 Business Standard", qty: "10", unitCost: "11.25", unitPrice: "14.10" },
      { kind: "mano_obra", description: "Instalación", qty: 1.5, unitCost: 0, unitPrice: 100, taxable: false },
    ]);
    expect(t.lines[0]).toEqual({ kind: "equipo", description: "FortiGate 40F", sku: "FG-40F", qty: "1", unitCost: "450.00", unitPrice: "620.50", taxable: true, lineCost: "450.00", lineTotal: "620.50" });
    expect(t.lines[2]!.lineTotal).toBe("150.00");
    expect(t.lines[1]!.sku).toBeNull();
    expect(t.subtotal).toBe("911.50");
    expect(t.tax).toBe("53.31"); // 7 % of 761.50 = 53.305 → 53.31
    expect(t.total).toBe("964.81");
    expect(t.costTotal).toBe("562.50");
    expect(t.marginPercent).toBe("38.29");
    expect(t.lowMargin).toBe(false);
  });
  it("flags a low or undefined margin and accepts another rate", () => {
    const low = computeProposal([{ kind: "equipo", description: "Switch", qty: 2, unitCost: 100, unitPrice: 110 }], "0");
    expect(low.tax).toBe("0.00");
    expect(low.marginPercent).toBe("9.09");
    expect(low.lowMargin).toBe(true);
    const zero = computeProposal([{ kind: "otro", description: "Cortesía", qty: 1, unitCost: 0, unitPrice: 0 }]);
    expect(zero.marginPercent).toBeNull();
    expect(zero.lowMargin).toBe(true);
  });
  it("rejects empty proposals and bad lines with Spanish messages", () => {
    expect(() => computeProposal([])).toThrow(ProposalError);
    expect(() => computeProposal([{ kind: "equipo", description: "x", qty: 0, unitCost: 1, unitPrice: 1 }])).toThrow(/cantidad/);
    expect(() => computeProposal([{ kind: "equipo", description: "x", qty: "1.234", unitCost: 1, unitPrice: 1 }])).toThrow(/decimales/);
    expect(() => computeProposal([{ kind: "equipo", description: "x", qty: 1, unitCost: -1, unitPrice: 1 }])).toThrow(/negativos/);
    expect(() => computeProposal([{ kind: "equipo", description: "x", qty: 1, unitCost: 1, unitPrice: "abc" }])).toThrow(/números/);
    expect(() => computeProposal([{ kind: "equipo", description: "x", qty: "Infinity", unitCost: 1, unitPrice: 1 }])).toThrow(/cantidad/);
  });
});

describe("priceForMargin", () => {
  it("price = cost / (1 − m)", () => {
    expect(priceForMargin("450", 25)).toBe("600.00");
    expect(priceForMargin(100, "0")).toBe("100.00");
    expect(() => priceForMargin(100, 100)).toThrow(/margen/);
    expect(() => priceForMargin(100, -1)).toThrow(/margen/);
  });
});

describe("nextStatus", () => {
  it("follows draft → approval → approved → sent → accepted/rejected", () => {
    expect(nextStatus("borrador", "enviar_a_aprobacion")).toBe("por_aprobar");
    expect(nextStatus("por_aprobar", "aprobar")).toBe("aprobada");
    expect(nextStatus("por_aprobar", "devolver")).toBe("borrador");
    expect(nextStatus("aprobada", "devolver")).toBe("borrador");
    expect(nextStatus("aprobada", "marcar_enviada")).toBe("enviada");
    expect(nextStatus("enviada", "aceptar")).toBe("aceptada");
    expect(nextStatus("enviada", "rechazar")).toBe("rechazada");
    expect(nextStatus("enviada", "anular")).toBe("anulada");
    expect(nextStatus("borrador", "editar")).toBe("borrador");
  });
  it("never sends without approval and never edits after the draft", () => {
    expect(() => nextStatus("borrador", "marcar_enviada")).toThrow(/enviada/);
    expect(() => nextStatus("por_aprobar", "editar")).toThrow(ProposalError);
    expect(() => nextStatus("aceptada", "anular")).toThrow(ProposalError);
    try {
      nextStatus("rechazada", "aprobar");
    } catch (e) {
      expect((e as ProposalError).code).toBe("transicion_invalida");
    }
  });
});

describe("numbering and validity", () => {
  it("PRO-YYYY-NNNN and end of the Panamá day", () => {
    expect(formatProposalNumber(2026, 7)).toBe("PRO-2026-0007");
    expect(validUntil(new Date("2026-12-04T15:00:00Z"), 15).toISOString()).toBe("2026-12-20T04:59:59.999Z");
  });
});
