import { describe, expect, it } from "vitest";

import { CREDIT_NOTE_REASON_LABEL, type CreditNotePdfView, creditNoteHtml } from "./credit-note.html.js";
import { type InvoicePdfView, invoiceHtml } from "./invoice.html.js";
import { SIMULATED_BANNER, esc, moneyLabel, qtyLabel, ratePercent } from "./layout.js";

const issuer = { name: "Vijor Networks, S.A.", ruc: "155586305-2-2014", dv: "26", address: "San Francisco, Ciudad de Panamá" };
const receiver = { company: "TEST <script>alert(1)</script> & Hijos, S.A.", ruc: "155700000-1-2020", dv: "45" };

// Deliberately unusual amounts: the template must print these and only these.
function invoiceView(over: Partial<InvoicePdfView> = {}): InvoicePdfView {
  return {
    issuer,
    receiver,
    number: "FAC-2026-000123",
    fiscalNumber: "FE-01-001-0000000123",
    issuedAt: new Date("2026-12-01T12:00:00Z"),
    dueAt: new Date("2027-01-07T05:00:00Z"),
    itbmsRate: "0.0700",
    lines: [
      { description: "Plan Negocio · diciembre de 2026", qty: "1.0000", unitPrice: "1371.13", amount: "1371.13" },
      { description: "Conecta: gestión de enlace por sede", qty: "2.0000", unitPrice: "77.77", amount: "155.54" },
      { description: "Descuento combo (10 %)", qty: "1.0000", unitPrice: "-137.11", amount: "-137.11" },
    ],
    subtotal: "1526.67",
    discount: "-137.11",
    itbms: "97.30",
    total: "1486.86",
    cufe: "FE-SIM-0123456789abcdef",
    qrUrl: "https://dgi-fep.mef.gob.pa/Consultas/FacturasPorCUFE?cufe=FE-SIM-0123456789abcdef",
    protocol: "SIM-FAC-2026-000123",
    pacSimulated: true,
    firstInvoice: true,
    guaranteeUntil: new Date("2026-12-31T17:00:00Z"),
    waivedInstallationValue: "213.31",
    payLink: "http://localhost:3100/factura/abc?token=0123",
    ...over,
  };
}

const bodyOf = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, "");
const amountsIn = (html: string) => [...bodyOf(html).matchAll(/-?\$[\d,]+\.\d{2}/g)].map((m) => m[0]);

describe("layout helpers", () => {
  it("money, quantity and rate labels without locale APIs", () => {
    expect(moneyLabel("1234.5")).toBe("$1,234.50");
    expect(moneyLabel("-45.25")).toBe("-$45.25");
    expect(moneyLabel("0")).toBe("$0.00");
    expect(moneyLabel("-0.00")).toBe("$0.00");
    expect(moneyLabel("1000000")).toBe("$1,000,000.00");
    expect(moneyLabel("0.005")).toBe("$0.01");
    expect(qtyLabel("1.0000")).toBe("1");
    expect(qtyLabel("0.5000")).toBe("0.5");
    expect(ratePercent("0.0700")).toBe("7");
    expect(ratePercent("0.07")).toBe("7");
    expect(esc(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(esc(null)).toBe("");
  });
});

describe("invoice.html.ts (§6.3)", () => {
  it("prints the fiscal data, the dates in Panamá, every line, totals and the notes", () => {
    const html = invoiceHtml(invoiceView());
    expect(html).toContain("Vijor Networks, S.A. · RUC 155586305-2-2014 DV 26 · San Francisco, Ciudad de Panamá");
    expect(html).toContain("Factura electrónica FE-01-001-0000000123 · FAC-2026-000123");
    expect(html).toContain("RUC 155700000-1-2020 DV 45");
    expect(html).toContain("Fecha de emisión: 1 de diciembre de 2026");
    // §17 H8: dueAt 2027-01-07T05:00Z is the exclusive deadline → the last day to pay is 6 January.
    expect(html).toContain("Vence el 6 de enero de 2027");
    for (const h of ["Descripción", "Cant.", "Precio", "Importe", "Subtotal", "Descuentos", "ITBMS (7 %)", "Total"]) expect(html).toContain(h);
    expect(html).toContain("CUFE: FE-SIM-0123456789abcdef");
    expect(html).toContain("Consulta en la DGI: https://dgi-fep.mef.gob.pa/Consultas/FacturasPorCUFE?cufe=FE-SIM-0123456789abcdef");
    expect(html).toContain("Protocolo de autorización: SIM-FAC-2026-000123");
    expect(html).toContain("Garantía del primer mes: si cancelas antes del 31 de diciembre de 2026, no pagas la mensualidad de este primer mes.");
    expect(html).toContain("Instalación sin costo por promoción (valor $213.31 más ITBMS).");
    expect(html).toContain("Pagos: http://localhost:3100/factura/abc?token=0123");
  });

  it("the test banner appears only when the PAC is simulated", () => {
    expect(invoiceHtml(invoiceView())).toContain("DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL");
    expect(SIMULATED_BANNER).toBe("DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL");
    const real = invoiceHtml(invoiceView({ pacSimulated: false }));
    expect(real).not.toContain("DOCUMENTO DE PRUEBA");
    expect(real).not.toContain('class="banner"');
  });

  it("never a hard-coded price: every amount printed comes from the view", () => {
    const v = invoiceView();
    const allowed = new Set([...v.lines.flatMap((l) => [l.unitPrice, l.amount]), v.subtotal, v.discount, v.itbms, v.total, v.waivedInstallationValue ?? "0"].map(moneyLabel));
    const printed = amountsIn(invoiceHtml(v));
    expect(printed.length).toBeGreaterThan(0);
    for (const a of printed) expect(allowed, `unexpected amount ${a}`).toContain(a);
    // and the same template with other numbers prints none of the first ones
    const other = invoiceView({ lines: [{ description: "Plan Básico", qty: "1", unitPrice: "9.99", amount: "9.99" }], subtotal: "9.99", discount: "0.00", itbms: "0.70", total: "10.69", waivedInstallationValue: null });
    for (const a of amountsIn(invoiceHtml(other))) expect(["$9.99", "$0.00", "$0.70", "$10.69"]).toContain(a);
  });

  it("escapes every value (company name, descriptions, links)", () => {
    const html = invoiceHtml(invoiceView({ lines: [{ description: "<b>x</b>", qty: "1", unitPrice: "1.00", amount: "1.00" }], payLink: 'http://x.test/?a="1"&b=<2>' }));
    const body = bodyOf(html);
    expect(body).not.toContain("<script>");
    expect(body).toContain("TEST &lt;script&gt;alert(1)&lt;/script&gt; &amp; Hijos, S.A.");
    expect(body).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(body).toContain("http://x.test/?a=&quot;1&quot;&amp;b=&lt;2&gt;");
  });

  it("omits the optional blocks: no guarantee, no waived installation, no fiscal data yet, no fiscal number", () => {
    const html = invoiceHtml(invoiceView({ firstInvoice: false, waivedInstallationValue: null, cufe: null, qrUrl: null, protocol: null, fiscalNumber: null }));
    expect(html).not.toContain("Garantía del primer mes");
    expect(html).not.toContain("Instalación sin costo");
    expect(html).not.toContain("CUFE:");
    expect(html).not.toContain("Protocolo de autorización");
    expect(html).toContain("Factura electrónica FAC-2026-000123");
    for (const bad of ["undefined", "null", "NaN", "usted"]) expect(bodyOf(html)).not.toContain(bad);
    // firstInvoice without a guarantee date prints nothing either
    expect(invoiceHtml(invoiceView({ guaranteeUntil: null }))).not.toContain("Garantía del primer mes");
  });
});

function creditView(over: Partial<CreditNotePdfView> = {}): CreditNotePdfView {
  return {
    issuer,
    receiver,
    number: "NC-2026-000007",
    fiscalNumber: "FE-04-001-0000000007",
    issuedAt: new Date("2026-12-10T15:00:00Z"),
    invoiceNumber: "FAC-2026-000123",
    invoiceCufe: "FE-SIM-0123456789abcdef",
    reason: "garantia",
    itbmsRate: "0.0700",
    lines: [
      { description: "Plan Negocio · diciembre de 2026", amount: "361.99" },
      { description: "Descuento combo (10 %)", amount: "-36.20" },
    ],
    subtotal: "325.79",
    itbms: "22.81",
    total: "348.60",
    cufe: "FE-SIM-fedcba9876543210",
    qrUrl: "https://dgi-fep.mef.gob.pa/Consultas/FacturasPorCUFE?cufe=FE-SIM-fedcba9876543210",
    protocol: "SIM-NC-2026-000007",
    pacSimulated: true,
    refund: { amount: "348.60", status: "aprobado" },
    payLink: "http://localhost:3100/factura/abc?token=0123",
    ...over,
  };
}

describe("credit-note.html.ts (§6.3)", () => {
  it("references the invoice and its CUFE, prints the reason, lines (incl. the reversed combo), totals and the refund", () => {
    const html = creditNoteHtml(creditView());
    expect(html).toContain("Nota de crédito NC-2026-000007 a la factura FAC-2026-000123 (CUFE FE-SIM-0123456789abcdef)");
    expect(html).toContain("Motivo: Garantía del primer mes");
    expect(html).toContain("-$36.20");
    expect(html).toContain("ITBMS (7 %)");
    expect(html).toContain("Reembolso a tu medio de pago");
    expect(html).toContain("CUFE: FE-SIM-fedcba9876543210");
    expect(html).toContain("Protocolo de autorización: SIM-NC-2026-000007");
    expect(html).toContain("Fecha de emisión: 10 de diciembre de 2026");
    expect(html).toContain(SIMULATED_BANNER);
    const v = creditView();
    const allowed = new Set([...v.lines.map((l) => l.amount), v.subtotal, v.itbms, v.total].map(moneyLabel));
    for (const a of amountsIn(html)) expect(allowed).toContain(a);
  });

  it("reason labels", () => {
    expect(CREDIT_NOTE_REASON_LABEL).toEqual({
      garantia: "Garantía del primer mes",
      terminacion: "Días no prestados por terminación del contrato",
      ajuste: "Ajuste de facturación",
      credito_sla: "Ajuste de facturación al cierre del contrato",
    });
    expect(creditNoteHtml(creditView({ reason: "terminacion" }))).toContain("Motivo: Días no prestados por terminación del contrato");
  });

  it("no banner when the PAC is real; no refund line without a refund; no invoice CUFE yet", () => {
    const html = creditNoteHtml(creditView({ pacSimulated: false, refund: null, invoiceCufe: null, fiscalNumber: null, cufe: null, qrUrl: null, protocol: null }));
    expect(html).not.toContain("DOCUMENTO DE PRUEBA");
    expect(html).not.toContain("Reembolso");
    expect(html).toContain("Nota de crédito NC-2026-000007 a la factura FAC-2026-000123</h1>");
    for (const bad of ["undefined", "null", "NaN"]) expect(bodyOf(html)).not.toContain(bad);
  });

  it("refund variants", () => {
    expect(creditNoteHtml(creditView({ refund: { amount: "1.00", status: "manual" } }))).toContain("Reembolso por transferencia: te escribimos para coordinarlo");
    expect(creditNoteHtml(creditView({ refund: { amount: "1.00", status: "pendiente" } }))).toContain("Reembolso a tu medio de pago (en proceso)");
    expect(creditNoteHtml(creditView({ refund: { amount: "1.00", status: "rechazado" } }))).toContain("Reembolso pendiente: te escribimos para coordinarlo");
  });
});
