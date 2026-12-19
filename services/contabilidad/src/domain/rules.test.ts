import type { CreditNoteReason, InvoiceLineSource, PaymentChannel } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { assertBalanced } from "./mapping.js";
import { d, money } from "./money.js";
import type { DraftLine, DraftResult, SourceDoc } from "./roles.js";
import { discountRole, draftFor, REVENUE_ROLE, revenueRoleOf, reversalOf } from "./rules.js";

const AT = new Date("2026-11-20T15:00:00Z");
const ACC = "22222222-2222-4222-8222-222222222222";

function factura(lines: [InvoiceLineSource, string][], subtotal: string, discount: string, itbms: string, total: string, number = "FAC-2026-000001"): SourceDoc {
  return {
    kind: "factura",
    key: `factura:${number}`,
    sourceId: number,
    number,
    accountId: ACC,
    customerName: "TEST Ferretería",
    at: AT,
    simulated: false,
    lines: lines.map(([source, amount]) => ({ source, amount, description: source })),
    subtotal,
    discount,
    itbms,
    total,
  };
}

function pago(channel: PaymentChannel, paymentKind: "automatico" | "pagina" | "manual" | "retencion", amount: string, fee = "0.00", withheld = "0.00"): SourceDoc {
  return { kind: "pago", key: "pago:1", sourceId: "1", number: "FAC-2026-000001", accountId: ACC, at: AT, simulated: false, channel, paymentKind, amount, fee, withheld };
}

function nota(reason: CreditNoteReason, subtotal: string, itbms: string, total: string): SourceDoc {
  return {
    kind: "nota_credito",
    key: "nota_credito:1",
    sourceId: "1",
    number: "NC-2026-000001",
    invoiceNumber: "FAC-2026-000001",
    accountId: ACC,
    at: AT,
    simulated: false,
    reason,
    subtotal,
    itbms,
    total,
  };
}

function reembolso(status: "aprobado" | "rechazado" | "manual", channel: PaymentChannel, amount: string): SourceDoc {
  return { kind: "reembolso", key: "reembolso:1", sourceId: "1", number: "NC-2026-000001", accountId: ACC, at: AT, simulated: false, channel, status, amount };
}

/** [role, debit, credit] per line. */
const shape = (lines: readonly DraftLine[]) => lines.map((l) => [l.role, l.debit, l.credit]);

function ok(r: DraftResult) {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.detail}`);
  assertBalanced(r.draft.lines);
  return r.draft;
}

describe("T-R posting rules (rate 7 %)", () => {
  it("R1 invoice with plan, users, Conecta and combo discount; Σ 525.96 = 525.96", () => {
    const draft = ok(
      draftFor(
        factura(
          [
            ["plan", "375.00"],
            ["usuarios_conteo", "40.00"],
            ["conecta", "79.00"],
            ["combo", "-37.50"],
          ],
          "494.00",
          "37.50",
          "31.96",
          "488.46",
        ),
      ),
    );
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "488.46", "0.00"],
      ["ingreso_soporte", "0.00", "415.00"],
      ["ingreso_conecta", "0.00", "79.00"],
      ["descuento_combo", "37.50", "0.00"],
      ["itbms_por_pagar", "0.00", "31.96"],
    ]);
    const dr = draft.lines.reduce((a, l) => a.add(l.debit), d(0));
    const cr = draft.lines.reduce((a, l) => a.add(l.credit), d(0));
    expect(money(dr)).toBe("525.96");
    expect(money(cr)).toBe("525.96");
    expect(draft.memo).toBe("Factura FAC-2026-000001 · TEST Ferretería");
    expect(draft.lines.every((l) => l.description === draft.memo)).toBe(true);
  });
  it("R2 installation", () => {
    expect(shape(ok(draftFor(factura([["instalacion", "200.00"]], "200.00", "0.00", "14.00", "214.00"))).lines)).toEqual([
      ["cxc_clientes", "214.00", "0.00"],
      ["ingreso_instalacion", "0.00", "200.00"],
      ["itbms_por_pagar", "0.00", "14.00"],
    ]);
  });
  it("R3 SLA credit on the invoice", () => {
    const lines: [InvoiceLineSource, string][] = [
      ["plan", "375.00"],
      ["credito_sla", "-18.75"],
    ];
    expect(shape(ok(draftFor(factura(lines, "375.00", "18.75", "24.94", "381.19"))).lines)).toEqual([
      ["cxc_clientes", "381.19", "0.00"],
      ["ingreso_soporte", "0.00", "375.00"],
      ["credito_sla", "18.75", "0.00"],
      ["itbms_por_pagar", "0.00", "24.94"],
    ]);
  });
  it("R4 fully credited invoice drops the 0.00 cxc and itbms lines", () => {
    const lines: [InvoiceLineSource, string][] = [
      ["plan", "150.00"],
      ["credito_sla", "-150.00"],
    ];
    expect(shape(ok(draftFor(factura(lines, "150.00", "150.00", "0.00", "0.00"))).lines)).toEqual([
      ["ingreso_soporte", "0.00", "150.00"],
      ["credito_sla", "150.00", "0.00"],
    ]);
  });
  it("R5 lines inconsistent with the subtotal → datos_invalidos", () => {
    const r = draftFor(factura([["plan", "150.00"]], "160.00", "0.00", "11.20", "171.20"));
    expect(r).toMatchObject({ ok: false, code: "datos_invalidos" });
  });
  it("R6 all lines 0.00 → importe_cero", () => {
    expect(draftFor(factura([["plan", "0.00"]], "0.00", "0.00", "0.00", "0.00"))).toMatchObject({ ok: false, code: "importe_cero" });
  });
  it("R7 card payment with fee and withholding: funds credit aggregated 27.67", () => {
    const draft = ok(draftFor(pago("tarjeta", "automatico", "401.25", "14.54", "13.13")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "0.00", "401.25"],
      ["itbms_retenido_tarjeta", "13.13", "0.00"],
      ["por_liquidar_tarjeta", "401.25", "0.00"],
      ["por_liquidar_tarjeta", "0.00", "27.67"],
      ["comisiones_cobro", "14.54", "0.00"],
    ]);
    expect(draft.memo).toBe("Pago de FAC-2026-000001 (tarjeta)");
    expect(draft.lines.find((l) => l.role === "comisiones_cobro")?.description).toBe("Comisión estimada de cobro (tarjeta)");
    expect(draft.lines.find((l) => l.role === "itbms_retenido_tarjeta")?.description).toBe("ITBMS retenido por el adquirente");
  });
  it("R8 Yappy page payment: same role on both sides is not netted", () => {
    expect(shape(ok(draftFor(pago("yappy", "pagina", "160.50", "1.72"))).lines)).toEqual([
      ["cxc_clientes", "0.00", "160.50"],
      ["por_liquidar_yappy", "160.50", "0.00"],
      ["por_liquidar_yappy", "0.00", "1.72"],
      ["comisiones_cobro", "1.72", "0.00"],
    ]);
  });
  it("R9 ACH payment", () => {
    const draft = ok(draftFor(pago("ach", "automatico", "401.25", "0.35")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "0.00", "401.25"],
      ["por_liquidar_ach", "401.25", "0.00"],
      ["por_liquidar_ach", "0.00", "0.35"],
      ["comisiones_cobro", "0.35", "0.00"],
    ]);
    expect(draft.memo).toBe("Pago de FAC-2026-000001 (ACH)");
  });
  it("R10 manual partial payment", () => {
    expect(shape(ok(draftFor(pago("manual", "manual", "100.00"))).lines)).toEqual([
      ["cxc_clientes", "0.00", "100.00"],
      ["banco_principal", "100.00", "0.00"],
    ]);
  });
  it("R11 ITBMS withholding by the customer", () => {
    const draft = ok(draftFor(pago("manual", "retencion", "13.13")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "0.00", "13.13"],
      ["itbms_retenido_clientes", "13.13", "0.00"],
    ]);
    expect(draft.memo).toBe("Pago de FAC-2026-000001 (retención de ITBMS)");
  });
  it("R12 guarantee credit note", () => {
    const draft = ok(draftFor(nota("garantia", "375.00", "26.25", "401.25")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "0.00", "401.25"],
      ["nc_garantia", "375.00", "0.00"],
      ["itbms_por_pagar", "26.25", "0.00"],
    ]);
    expect(draft.memo).toBe("Nota de crédito NC-2026-000001 (garantía del primer mes)");
  });
  it("R13 termination credit note", () => {
    expect(shape(ok(draftFor(nota("terminacion", "120.00", "8.40", "128.40"))).lines)).toEqual([
      ["cxc_clientes", "0.00", "128.40"],
      ["nc_terminacion", "120.00", "0.00"],
      ["itbms_por_pagar", "8.40", "0.00"],
    ]);
  });
  it("R14 adjustment credit note without ITBMS has no ITBMS line; SLA reason maps to nc_credito_sla", () => {
    expect(shape(ok(draftFor(nota("ajuste", "50.00", "0.00", "50.00"))).lines)).toEqual([
      ["cxc_clientes", "0.00", "50.00"],
      ["nc_ajuste", "50.00", "0.00"],
    ]);
    expect(ok(draftFor(nota("credito_sla", "10.00", "0.70", "10.70"))).lines.map((l) => l.role)).toContain("nc_credito_sla");
  });
  it("R15 approved card refund credits the funds role", () => {
    const draft = ok(draftFor(reembolso("aprobado", "tarjeta", "401.25")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "401.25", "0.00"],
      ["por_liquidar_tarjeta", "0.00", "401.25"],
    ]);
    expect(draft.memo).toBe("Reembolso de NC-2026-000001");
  });
  it("R16 manual refund → reembolsos_por_pagar, memo says pending manual payment", () => {
    const draft = ok(draftFor(reembolso("manual", "manual", "50.00")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "50.00", "0.00"],
      ["reembolsos_por_pagar", "0.00", "50.00"],
    ]);
    expect(draft.memo).toBe("Reembolso de NC-2026-000001 pendiente de pago manual");
  });
  it("R17 rejected card refund → reembolsos_por_pagar, never a funds role", () => {
    const draft = ok(draftFor(reembolso("rechazado", "tarjeta", "401.25")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "401.25", "0.00"],
      ["reembolsos_por_pagar", "0.00", "401.25"],
    ]);
    expect(draft.lines.some((l) => l.role.startsWith("por_liquidar"))).toBe(false);
  });
  it("R18 synthetic negative line of source plan → descuento_otros", () => {
    const lines: [InvoiceLineSource, string][] = [
      ["plan", "300.00"],
      ["plan", "-10.00"],
    ];
    expect(shape(ok(draftFor(factura(lines, "300.00", "10.00", "20.30", "310.30"))).lines)).toEqual([
      ["cxc_clientes", "310.30", "0.00"],
      ["ingreso_soporte", "0.00", "300.00"],
      ["descuento_otros", "10.00", "0.00"],
      ["itbms_por_pagar", "0.00", "20.30"],
    ]);
  });
});

describe("refusals and edge cases", () => {
  it("invoice: discount or total inconsistent → datos_invalidos", () => {
    const lines: [InvoiceLineSource, string][] = [
      ["plan", "100.00"],
      ["combo", "-10.00"],
    ];
    expect(draftFor(factura(lines, "100.00", "5.00", "6.65", "101.65"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(factura(lines, "100.00", "10.00", "6.30", "96.31"))).toMatchObject({ ok: false, code: "datos_invalidos" });
  });
  it("invoice: malformed amount, negative total or positive discount source → datos_invalidos", () => {
    expect(draftFor(factura([["plan", "abc"]], "0.00", "0.00", "0.00", "0.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(factura([["plan", "1.005"]], "1.01", "0.00", "0.07", "1.08"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(factura([["plan", "10.00"]], "10.00", "0.00", "0.70", "-10.70"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    const r = draftFor(factura([["combo", "10.00"]], "10.00", "0.00", "0.70", "10.70"));
    expect(r).toMatchObject({ ok: false, code: "datos_invalidos" });
    if (!r.ok) expect(r.detail).toContain("combo");
  });
  it("invoice: a 0.00 discount-source line is ignored", () => {
    const lines: [InvoiceLineSource, string][] = [
      ["plan", "100.00"],
      ["combo", "0.00"],
    ];
    expect(shape(ok(draftFor(factura(lines, "100.00", "0.00", "7.00", "107.00"))).lines)).toHaveLength(3);
  });
  it("invoice: revenue sources map as §8.1.2", () => {
    expect(REVENUE_ROLE.usuarios_contratados).toBe("ingreso_soporte");
    expect(REVENUE_ROLE.visita_extra).toBe("ingreso_visitas");
    expect(REVENUE_ROLE.terminacion).toBe("ingreso_terminacion");
    expect(REVENUE_ROLE.productos).toBe("ingreso_productos");
    expect(REVENUE_ROLE.combo).toBeUndefined();
    expect(discountRole("combo")).toBe("descuento_combo");
    expect(discountRole("credito_sla")).toBe("credito_sla");
    expect(discountRole("conecta")).toBe("descuento_otros");
    const lines: [InvoiceLineSource, string][] = [
      ["usuarios_contratados", "40.00"],
      ["visita_extra", "40.00"],
      ["terminacion", "20.00"],
    ];
    expect(shape(ok(draftFor(factura(lines, "100.00", "0.00", "7.00", "107.00"))).lines)).toEqual([
      ["cxc_clientes", "107.00", "0.00"],
      ["ingreso_soporte", "0.00", "40.00"],
      ["ingreso_visitas", "0.00", "40.00"],
      ["ingreso_terminacion", "0.00", "20.00"],
      ["itbms_por_pagar", "0.00", "7.00"],
    ]);
  });
  it("payment: negative or malformed amounts → datos_invalidos; retention with a fee → datos_invalidos; all zero → importe_cero", () => {
    expect(draftFor(pago("tarjeta", "automatico", "-1.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(pago("tarjeta", "automatico", "1.00", "x"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(pago("manual", "retencion", "13.13", "1.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(pago("manual", "retencion", "13.13", "0.00", "1.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(pago("tarjeta", "automatico", "0.00"))).toMatchObject({ ok: false, code: "importe_cero" });
  });
  it("credit note: subtotal + itbms ≠ total, negative or malformed → datos_invalidos", () => {
    expect(draftFor(nota("ajuste", "50.00", "3.50", "50.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(nota("ajuste", "-50.00", "0.00", "-50.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(nota("ajuste", "5O.00", "0.00", "50.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(nota("ajuste", "0.00", "0.00", "0.00"))).toMatchObject({ ok: false, code: "importe_cero" });
  });
  it("refund: negative or malformed → datos_invalidos; 0.00 → importe_cero; ACH/Yappy approved credit their funds role", () => {
    expect(draftFor(reembolso("aprobado", "tarjeta", "-1.00"))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(reembolso("aprobado", "tarjeta", ""))).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor(reembolso("aprobado", "tarjeta", "0.00"))).toMatchObject({ ok: false, code: "importe_cero" });
    expect(ok(draftFor(reembolso("aprobado", "ach", "5.00"))).lines[1]?.role).toBe("por_liquidar_ach");
    expect(ok(draftFor(reembolso("aprobado", "yappy", "5.00"))).lines[1]?.role).toBe("por_liquidar_yappy");
    expect(ok(draftFor(reembolso("aprobado", "manual", "5.00"))).lines[1]?.role).toBe("banco_principal");
  });
});

describe("reversalOf", () => {
  const r1 = ok(
    draftFor(
      factura(
        [
          ["plan", "375.00"],
          ["usuarios_conteo", "40.00"],
          ["conecta", "79.00"],
          ["combo", "-37.50"],
        ],
        "494.00",
        "37.50",
        "31.96",
        "488.46",
      ),
    ),
  );
  it("R1 reversed is balanced and every line swapped, same roles, prefixed description", () => {
    const rev = reversalOf(r1.lines);
    assertBalanced(rev);
    rev.forEach((l, i) => {
      const o = r1.lines[i];
      expect(l.role).toBe(o?.role);
      expect(l.debit).toBe(o?.credit);
      expect(l.credit).toBe(o?.debit);
      expect(l.description).toBe(`Reverso: ${o?.description}`);
    });
  });
  it("reversing twice returns the original and keeps extra fields", () => {
    expect(reversalOf(reversalOf(r1.lines))).toEqual(r1.lines);
    const withAccount = r1.lines.map((l) => ({ ...l, accountId: `acc-${l.role}` }));
    expect(reversalOf(withAccount)[0]?.accountId).toBe("acc-cxc_clientes");
  });
});

describe("property: 200 random invoices always balance (seeded PRNG)", () => {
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
  const rand = mulberry32(20261107);
  const int = (max: number) => Math.floor(rand() * (max + 1));
  const POSITIVE: InvoiceLineSource[] = ["plan", "usuarios_contratados", "usuarios_conteo", "conecta", "instalacion", "visita_extra", "terminacion"];
  const NEGATIVE: InvoiceLineSource[] = ["combo", "credito_sla", "plan", "conecta"];
  const cents = (c: number) => money(d(c).div(100));

  it("every ok draft balances and debits CxC with the total", () => {
    let okCount = 0;
    for (let i = 0; i < 200; i++) {
      const lines: [InvoiceLineSource, string][] = [];
      let pos = 0;
      const nPos = 1 + int(4);
      for (let j = 0; j < nPos; j++) {
        const c = int(100_000);
        pos += c;
        lines.push([POSITIVE[int(POSITIVE.length - 1)] ?? "plan", cents(c)]);
      }
      let neg = 0;
      const nNeg = int(2);
      for (let j = 0; j < nNeg; j++) {
        const c = Math.min(int(20_000), pos - neg);
        if (c === 0) continue;
        neg += c;
        lines.push([NEGATIVE[int(NEGATIVE.length - 1)] ?? "combo", cents(-c)]);
      }
      const net = d(pos - neg).div(100);
      const itbms = money(net.mul("0.07"));
      const total = money(net.add(itbms));
      const r = draftFor(factura(lines, cents(pos), cents(neg), itbms, total, `FAC-2026-${String(i + 1).padStart(6, "0")}`));
      if (pos === 0) {
        expect(r).toMatchObject({ ok: false, code: "importe_cero" });
        continue;
      }
      const draft = ok(r);
      okCount++;
      const cxc = draft.lines.find((l) => l.role === "cxc_clientes");
      expect(cxc?.debit ?? "0.00").toBe(total);
      for (const l of draft.lines) expect(d(l.debit).isZero() !== d(l.credit).isZero()).toBe(true);
    }
    expect(okCount).toBeGreaterThan(190);
  });
});

describe("A2: carrier penalty absorbed by Vijor (first-month guarantee)", () => {
  const doc: SourceDoc = { kind: "costo_operador", key: "costo_operador:c-1:0", sourceId: "cost-1", number: "Sede principal", accountId: "a-1", at: new Date("2026-11-20T05:00:00Z"), simulated: false, amount: "410.00", reference: "OP-123" };
  it("debits the absorbed-penalty cost and credits the payable to carriers", () => {
    const r = draftFor(doc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft.lines.map((l) => [l.role, l.debit, l.credit])).toEqual([
      ["gasto_penalidad_operador", "410.00", "0.00"],
      ["cxp_operadores", "0.00", "410.00"],
    ]);
    expect(r.draft.memo).toBe("Penalidad del operador absorbida · Sede principal (OP-123)");
    assertBalanced(r.draft.lines);
  });
  it("refuses a negative or invalid amount and drops a zero one", () => {
    expect(draftFor({ ...doc, amount: "-1.00" })).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor({ ...doc, amount: "abc" })).toMatchObject({ ok: false, code: "datos_invalidos" });
    expect(draftFor({ ...doc, amount: "0.00" })).toMatchObject({ ok: false, code: "importe_cero" });
  });
});

describe("A3: other products and services", () => {
  it("an invoice with product lines posts them to ingreso_productos, apart from support and installation", () => {
    const lines: [InvoiceLineSource, string][] = [
      ["plan", "375.00"],
      ["productos", "899.98"],
      ["productos", "125.00"],
      ["instalacion", "200.00"],
    ];
    const draft = ok(draftFor(factura(lines, "1599.98", "0.00", "112.00", "1711.98")));
    expect(shape(draft.lines)).toEqual([
      ["cxc_clientes", "1711.98", "0.00"],
      ["ingreso_soporte", "0.00", "375.00"],
      ["ingreso_instalacion", "0.00", "200.00"],
      ["itbms_por_pagar", "0.00", "112.00"],
      ["ingreso_productos", "0.00", "1024.98"],
    ]);
  });

  it("a negative product line is a discount, never revenue", () => {
    expect(discountRole("productos")).toBe("descuento_otros");
  });
});

describe("A4 services revenue", () => {
  it("posts services to ingreso_servicios and Internet Vijor to ingreso_conecta", () => {
    expect(revenueRoleOf({ source: "servicios", code: "vigilado" })).toBe("ingreso_servicios");
    expect(revenueRoleOf({ source: "servicios", code: "instalacion" })).toBe("ingreso_servicios");
    // Phase 14: servers (plans and their installation) are services revenue too (4107)
    expect(revenueRoleOf({ source: "servicios", code: "servidores_critico" })).toBe("ingreso_servicios");
    expect(revenueRoleOf({ source: "servicios", code: "instalacion_servidor" })).toBe("ingreso_servicios");
    expect(revenueRoleOf({ source: "servicios", code: "internet_vijor" })).toBe("ingreso_conecta");
    expect(revenueRoleOf({ source: "servicios", code: "internet_empresarial" })).toBe("ingreso_conecta");
    expect(revenueRoleOf({ source: "servicios", code: "microsoft_365" })).toBe("ingreso_servicios");
    expect(revenueRoleOf({ source: "conecta", code: "internet_vijor" })).toBe("ingreso_conecta");
    expect(revenueRoleOf({ source: "combo", code: "combo" })).toBeUndefined();
  });
});
