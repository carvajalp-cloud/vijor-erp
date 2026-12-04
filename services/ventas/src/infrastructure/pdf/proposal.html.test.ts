import { describe, expect, it } from "vitest";

import { computeProposal } from "../../domain/proposal.js";

import { proposalHtml } from "./proposal.html.js";

describe("proposalHtml", () => {
  const t = computeProposal([
    { kind: "equipo", description: "FortiGate <40F>", sku: "FG-40F", qty: 1, unitCost: "450", unitPrice: "620.50" },
    { kind: "mano_obra", description: "Instalación", qty: 1, unitCost: "0", unitPrice: "150", taxable: false },
  ]);
  const base = {
    number: "PRO-2026-0001",
    title: "Firewall para la sede",
    issuedAt: new Date("2026-12-04T15:00:00Z"),
    validUntil: new Date("2026-12-20T04:59:59Z"),
    company: "Ferretería Uno, S.A.",
    contactName: "Ana Pérez",
    contactRole: "Gerente",
    lines: t.lines,
    taxRate: "0.07",
    subtotal: t.subtotal,
    tax: t.tax,
    total: t.total,
    paymentTerms: "50 % de anticipo",
    deliveryTerms: null,
    notes: null,
    approvedByName: "Pablo Carvajal",
    draft: false,
  };

  it("prints prices and totals, escapes text and never shows costs or margin", () => {
    const html = proposalHtml(base);
    expect(html).toContain("PRO-2026-0001");
    expect(html).toContain("FortiGate &lt;40F&gt;");
    expect(html).toContain("exento de ITBMS");
    expect(html).toContain("ITBMS (7 %)");
    expect(html).toContain("Forma de pago");
    expect(html).toContain("Pablo Carvajal");
    expect(html).not.toContain("450");
    expect(html).not.toMatch(/margen|costo/i);
    expect(html).not.toContain("BORRADOR");
    expect(html).not.toContain("Entrega e instalación");
  });

  it("marks a draft and works without company", () => {
    const html = proposalHtml({ ...base, draft: true, company: null, contactRole: null, validUntil: null, notes: "Línea 1\nLínea 2", approvedByName: null });
    expect(html).toContain("BORRADOR");
    expect(html).toContain("<strong>Ana Pérez</strong>");
    expect(html).not.toContain("válida hasta");
    expect(html).toContain("Notas");
  });
});
