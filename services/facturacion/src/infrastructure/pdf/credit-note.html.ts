import { dateLabel } from "../../domain/time.js";

import { type PdfIssuer, type PdfReceiver, esc, moneyLabel, page, ratePercent } from "./layout.js";

export type CreditNotePdfReason = "garantia" | "terminacion" | "ajuste" | "credito_sla";

/** Reason as printed (§6.3; `credito_sla` from §17 H5: the SLA credits left at the end of a contract). */
export const CREDIT_NOTE_REASON_LABEL: Record<CreditNotePdfReason, string> = {
  garantia: "Garantía del primer mes",
  terminacion: "Días no prestados por terminación del contrato",
  ajuste: "Ajuste de facturación",
  credito_sla: "Ajuste de facturación al cierre del contrato",
};

export interface CreditNotePdfView {
  issuer: PdfIssuer;
  receiver: PdfReceiver;
  number: string;
  fiscalNumber: string | null;
  issuedAt: Date;
  invoiceNumber: string;
  invoiceCufe: string | null;
  reason: CreditNotePdfReason;
  itbmsRate: string;
  /** Positive = credited; negative = the reversed share of a discount (combo, §17 B1). */
  lines: { description: string; amount: string }[];
  subtotal: string;
  itbms: string;
  total: string;
  cufe: string | null;
  qrUrl: string | null;
  protocol: string | null;
  pacSimulated: boolean;
  /** The refund of the paid share, when there is one. */
  refund: { amount: string; status: "pendiente" | "aprobado" | "rechazado" | "manual" } | null;
  payLink: string;
}

const REFUND_TEXT: Record<NonNullable<CreditNotePdfView["refund"]>["status"], string> = {
  aprobado: "Reembolso a tu medio de pago",
  pendiente: "Reembolso a tu medio de pago (en proceso)",
  rechazado: "Reembolso pendiente: te escribimos para coordinarlo",
  manual: "Reembolso por transferencia: te escribimos para coordinarlo",
};

export function creditNoteHtml(v: CreditNotePdfView): string {
  const title = `Nota de crédito ${v.fiscalNumber ? `${v.fiscalNumber} · ` : ""}${v.number}`;
  const heading = `Nota de crédito ${v.number} a la factura ${v.invoiceNumber}${v.invoiceCufe ? ` (CUFE ${v.invoiceCufe})` : ""}`;
  const rows = v.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${esc(moneyLabel(l.amount))}</td></tr>`).join("\n");
  const fiscal: string[] = [];
  if (v.cufe) fiscal.push(`CUFE: ${esc(v.cufe)}`);
  if (v.qrUrl) fiscal.push(`Consulta en la DGI: ${esc(v.qrUrl)}`);
  if (v.protocol) fiscal.push(`Protocolo de autorización: ${esc(v.protocol)}`);

  const body = `
<h1>${esc(heading)}</h1>
<div class="box">
  <strong>${esc(v.receiver.company)}</strong><br>
  RUC ${esc(v.receiver.ruc)} DV ${esc(v.receiver.dv)}<br>
  <span class="muted">Fecha de emisión: ${esc(dateLabel(v.issuedAt))} · Motivo: ${esc(CREDIT_NOTE_REASON_LABEL[v.reason])}</span>
</div>
<table>
  <thead><tr><th>Descripción</th><th class="num">Importe</th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>
<table class="totals">
  <tr><td>Subtotal</td><td class="num">${esc(moneyLabel(v.subtotal))}</td></tr>
  <tr><td>ITBMS (${esc(ratePercent(v.itbmsRate))} %)</td><td class="num">${esc(moneyLabel(v.itbms))}</td></tr>
  <tr class="grand"><td>Total</td><td class="num">${esc(moneyLabel(v.total))}</td></tr>
  ${v.refund ? `<tr><td>${esc(REFUND_TEXT[v.refund.status])}</td><td class="num">${esc(moneyLabel(v.refund.amount))}</td></tr>` : ""}
</table>
${fiscal.length ? `<div class="fiscal">${fiscal.map((f) => `<div>${f}</div>`).join("")}</div>` : ""}`;

  return page({ title, issuer: v.issuer, simulated: v.pacSimulated, body, footer: `Pagos: ${esc(v.payLink)}` });
}
