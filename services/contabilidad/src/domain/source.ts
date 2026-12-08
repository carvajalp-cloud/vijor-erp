import type { CostoOperadorAbsorbido, FacturaEmitida, NotaCreditoEmitida, PagoRegistrado, PayloadOf, ReembolsoProcesado } from "@vijor/events";

import type { SourceDoc } from "./roles.js";
import { paDate } from "./time.js";

/**
 * Normalizers (CONTRACT §8.1.1, minor 11): one signature `(p, { simulated })` for the four money events.
 * They copy amounts (`.amount`), never read a clock and never guess `simulated` (the application passes
 * it: invoice = `p.pacSimulated`; payment, credit note and refund = their invoice's source document).
 */
export interface NormalizeOptions {
  simulated: boolean;
}

export type InvoiceDoc = Extract<SourceDoc, { kind: "factura" }>;
export type PaymentDoc = Extract<SourceDoc, { kind: "pago" }>;
export type CreditNoteDoc = Extract<SourceDoc, { kind: "nota_credito" }>;
export type RefundDoc = Extract<SourceDoc, { kind: "reembolso" }>;
export type AbsorbedCostDoc = Extract<SourceDoc, { kind: "costo_operador" }>;

/** Business keys (D2): one per document, every refund status included. */
export const businessKey = {
  factura: (invoiceId: string): string => `factura:${invoiceId}`,
  pago: (paymentId: string): string => `pago:${paymentId}`,
  nota_credito: (creditNoteId: string): string => `nota_credito:${creditNoteId}`,
  reembolso: (refundId: string): string => `reembolso:${refundId}`,
  costo_operador: (contractId: string, siteIdx: number): string => `costo_operador:${contractId}:${siteIdx}`,
  gasto: (expenseId: string): string => `gasto:${expenseId}`,
} as const;

export function normalizeInvoice(p: PayloadOf<typeof FacturaEmitida>, opts: NormalizeOptions): InvoiceDoc {
  const doc: InvoiceDoc = {
    kind: "factura",
    key: businessKey.factura(p.invoiceId),
    sourceId: p.invoiceId,
    number: p.number,
    cufe: p.cufe,
    accountId: p.accountId,
    customerName: p.company,
    at: new Date(p.issuedAt),
    simulated: opts.simulated,
    lines: p.lines.map((l) => ({ source: l.source, amount: l.amount.amount, description: l.description, ...(l.source === "servicios" ? { code: l.code } : {}) })),
    subtotal: p.subtotal.amount,
    discount: p.discount.amount,
    itbms: p.itbms.amount,
    total: p.total.amount,
  };
  if (p.fiscalNumber !== undefined) doc.fiscalNumber = p.fiscalNumber;
  return doc;
}

export function normalizePayment(p: PayloadOf<typeof PagoRegistrado>, opts: NormalizeOptions): PaymentDoc {
  return {
    kind: "pago",
    key: businessKey.pago(p.paymentId),
    sourceId: p.paymentId,
    number: p.invoiceNumber,
    accountId: p.accountId,
    at: new Date(p.paidAt),
    simulated: opts.simulated,
    channel: p.channel,
    paymentKind: p.kind,
    amount: p.amount.amount,
    fee: p.feeEstimated.amount,
    withheld: p.itbmsWithheld.amount,
  };
}

export function normalizeCreditNote(p: PayloadOf<typeof NotaCreditoEmitida>, opts: NormalizeOptions): CreditNoteDoc {
  const doc: CreditNoteDoc = {
    kind: "nota_credito",
    key: businessKey.nota_credito(p.creditNoteId),
    sourceId: p.creditNoteId,
    number: p.number,
    cufe: p.cufe,
    invoiceNumber: p.invoiceNumber,
    accountId: p.accountId,
    at: new Date(p.issuedAt),
    simulated: opts.simulated,
    reason: p.reason,
    subtotal: p.subtotal.amount,
    itbms: p.itbms.amount,
    total: p.total.amount,
  };
  if (p.fiscalNumber !== undefined) doc.fiscalNumber = p.fiscalNumber;
  return doc;
}

export function normalizeRefund(p: PayloadOf<typeof ReembolsoProcesado>, opts: NormalizeOptions): RefundDoc {
  return {
    kind: "reembolso",
    key: businessKey.reembolso(p.refundId),
    sourceId: p.refundId,
    number: p.creditNoteNumber,
    accountId: p.accountId,
    at: new Date(p.at),
    simulated: opts.simulated,
    channel: p.channel,
    status: p.status,
    amount: p.amount.amount,
  };
}

/** A2: one absorbed carrier cost per contract × site (business key), dated when the link's service ended. */
export function normalizeAbsorbedCost(p: PayloadOf<typeof CostoOperadorAbsorbido>): AbsorbedCostDoc {
  return {
    kind: "costo_operador",
    key: businessKey.costo_operador(p.contractId, p.siteIdx),
    sourceId: p.costId,
    number: p.site,
    accountId: p.accountId,
    at: new Date(p.effectiveAt),
    simulated: false,
    amount: p.amount.amount,
    ...(p.reference ? { reference: p.reference } : {}),
  };
}

/** D9: the document date = Panamá date of the document instant ("YYYY-MM-DD"). */
export function documentDateOf(doc: SourceDoc): string {
  return paDate(doc.at);
}
