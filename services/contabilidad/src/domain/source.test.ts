import { FacturaEmitida, NotaCreditoEmitida, PagoRegistrado, ReembolsoProcesado } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { businessKey, documentDateOf, normalizeAbsorbedCost, normalizeCreditNote, normalizeInvoice, normalizePayment, normalizeRefund } from "./source.js";

const usd = (amount: string) => ({ amount, currency: "USD" as const });
const INV = "11111111-1111-4111-8111-111111111111";
const ACC = "22222222-2222-4222-8222-222222222222";
const PAY = "33333333-3333-4333-8333-333333333333";
const NC = "44444444-4444-4444-8444-444444444444";
const REF = "55555555-5555-4555-8555-555555555555";

const invoice = FacturaEmitida.payload.parse({
  invoiceId: INV,
  number: "FAC-2026-000001",
  fiscalNumber: "0000000123",
  accountId: ACC,
  company: "TEST Ferretería, S.A.",
  kind: "mensual",
  period: "2026-11",
  lines: [
    { code: "plan", description: "Plan Negocio", qty: "1", unitPrice: usd("375.00"), amount: usd("375.00"), source: "plan" },
    { code: "combo", description: "Descuento combo", qty: "1", unitPrice: usd("-37.50"), amount: usd("-37.50"), source: "combo" },
  ],
  subtotal: usd("375.00"),
  discount: usd("37.50"),
  itbms: usd("23.63"),
  total: usd("361.13"),
  balance: usd("361.13"),
  issuedAt: "2026-12-01T04:30:00Z",
  dueAt: "2026-12-11T05:00:00Z",
  dueDate: "2026-12-10",
  cufe: "FE-SIM-0001",
  pacSimulated: true,
  pdfKey: "facturas/x.pdf",
  link: { url: "https://vijor.test/f/1" },
  firstInvoice: false,
  charge: { mode: "automatico", gateway: "tarjeta" },
});

describe("source normalizers (one signature, no clock)", () => {
  it("normalizeInvoice copies amounts, CUFE, fiscal number and the company", () => {
    const doc = normalizeInvoice(invoice, { simulated: true });
    expect(doc).toEqual({
      kind: "factura",
      key: `factura:${INV}`,
      sourceId: INV,
      number: "FAC-2026-000001",
      fiscalNumber: "0000000123",
      cufe: "FE-SIM-0001",
      accountId: ACC,
      customerName: "TEST Ferretería, S.A.",
      at: new Date("2026-12-01T04:30:00Z"),
      simulated: true,
      lines: [
        { source: "plan", amount: "375.00", description: "Plan Negocio" },
        { source: "combo", amount: "-37.50", description: "Descuento combo" },
      ],
      subtotal: "375.00",
      discount: "37.50",
      itbms: "23.63",
      total: "361.13",
    });
    // the Panamá date of 04:30Z on Dec 1 is still Nov 30
    expect(documentDateOf(doc)).toBe("2026-11-30");
  });
  it("normalizeInvoice without fiscal number omits it; simulated comes from opts only", () => {
    const { fiscalNumber: _f, ...rest } = invoice;
    const doc = normalizeInvoice({ ...rest, pacSimulated: true }, { simulated: false });
    expect("fiscalNumber" in doc).toBe(false);
    expect(doc.simulated).toBe(false);
  });
  it("normalizePayment", () => {
    const p = PagoRegistrado.payload.parse({
      paymentId: PAY,
      invoiceId: INV,
      invoiceNumber: "FAC-2026-000001",
      accountId: ACC,
      channel: "tarjeta",
      kind: "automatico",
      amount: usd("401.25"),
      feeEstimated: usd("14.54"),
      itbmsWithheld: usd("13.13"),
      balanceAfter: usd("0.00"),
      partial: false,
      paidAt: "2026-11-20T15:00:00Z",
    });
    const doc = normalizePayment(p, { simulated: false });
    expect(doc).toEqual({
      kind: "pago",
      key: `pago:${PAY}`,
      sourceId: PAY,
      number: "FAC-2026-000001",
      accountId: ACC,
      at: new Date("2026-11-20T15:00:00Z"),
      simulated: false,
      channel: "tarjeta",
      paymentKind: "automatico",
      amount: "401.25",
      fee: "14.54",
      withheld: "13.13",
    });
    expect(documentDateOf(doc)).toBe("2026-11-20");
  });
  it("normalizeCreditNote with and without fiscal number", () => {
    const base = {
      creditNoteId: NC,
      number: "NC-2026-000001",
      accountId: ACC,
      invoiceId: INV,
      invoiceNumber: "FAC-2026-000001",
      reason: "garantia" as const,
      subtotal: usd("375.00"),
      itbms: usd("26.25"),
      total: usd("401.25"),
      cufe: "FE-SIM-0002",
      pacSimulated: true,
      pdfKey: "nc/x.pdf",
      link: { url: "https://vijor.test/nc/1" },
      issuedAt: "2026-11-21T15:00:00Z",
    };
    const doc = normalizeCreditNote(NotaCreditoEmitida.payload.parse({ ...base, fiscalNumber: "NC-FIS-1" }), { simulated: true });
    expect(doc).toMatchObject({
      kind: "nota_credito",
      key: `nota_credito:${NC}`,
      sourceId: NC,
      number: "NC-2026-000001",
      fiscalNumber: "NC-FIS-1",
      cufe: "FE-SIM-0002",
      invoiceNumber: "FAC-2026-000001",
      reason: "garantia",
      subtotal: "375.00",
      itbms: "26.25",
      total: "401.25",
      simulated: true,
    });
    const noFiscal = normalizeCreditNote(NotaCreditoEmitida.payload.parse(base), { simulated: false });
    expect("fiscalNumber" in noFiscal).toBe(false);
  });
  it("normalizeRefund keeps every status (business key per refund)", () => {
    const doc = normalizeRefund(
      ReembolsoProcesado.payload.parse({
        refundId: REF,
        creditNoteId: NC,
        creditNoteNumber: "NC-2026-000001",
        paymentId: PAY,
        accountId: ACC,
        channel: "tarjeta",
        amount: usd("401.25"),
        status: "rechazado",
        error: "tarjeta vencida",
        at: "2026-11-22T15:00:00Z",
      }),
      { simulated: true },
    );
    expect(doc).toEqual({
      kind: "reembolso",
      key: `reembolso:${REF}`,
      sourceId: REF,
      number: "NC-2026-000001",
      accountId: ACC,
      at: new Date("2026-11-22T15:00:00Z"),
      simulated: true,
      channel: "tarjeta",
      status: "rechazado",
      amount: "401.25",
    });
  });
  it("business keys", () => {
    expect(businessKey.factura("a")).toBe("factura:a");
    expect(businessKey.pago("a")).toBe("pago:a");
    expect(businessKey.nota_credito("a")).toBe("nota_credito:a");
    expect(businessKey.reembolso("a")).toBe("reembolso:a");
  });
});

describe("A2: normalizeAbsorbedCost", () => {
  it("one document per contract × site, dated when the link's service ended", () => {
    const doc = normalizeAbsorbedCost({
      costId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b",
      accountId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c",
      subscriptionId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d",
      contractId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5e",
      siteIdx: 1,
      site: "Bodega",
      amount: { amount: "410.00", currency: "USD" },
      penalty: { amount: "300.00", currency: "USD" },
      installation: { amount: "110.00", currency: "USD" },
      effectiveAt: "2026-11-20T05:00:00.000Z",
      recordedAt: "2026-11-20T15:00:00.000Z",
    });
    expect(doc).toEqual({
      kind: "costo_operador",
      key: "costo_operador:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5e:1",
      sourceId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b",
      number: "Bodega",
      accountId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c",
      at: new Date("2026-11-20T05:00:00.000Z"),
      simulated: false,
      amount: "410.00",
    });
    expect(businessKey.costo_operador("c", 0)).toBe("costo_operador:c:0");
  });
});
