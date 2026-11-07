import { dateLabel, dueDateOf } from "../../domain/time.js";

import { type PdfIssuer, type PdfReceiver, esc, moneyLabel, page, qtyLabel, ratePercent } from "./layout.js";

export interface InvoicePdfLine {
  description: string;
  qty: string;
  unitPrice: string;
  amount: string;
}

/** Everything the invoice PDF prints, taken from the invoice row and its lines (CONTRACT §6.3). */
export interface InvoicePdfView {
  issuer: PdfIssuer;
  receiver: PdfReceiver;
  number: string;
  fiscalNumber: string | null;
  issuedAt: Date;
  /** The exclusive deadline instant (`invoices.due_at`); printed as the Panamá `dueDateOf(dueAt)` (§17 H8). */
  dueAt: Date;
  itbmsRate: string;
  lines: InvoicePdfLine[];
  subtotal: string;
  discount: string;
  itbms: string;
  total: string;
  cufe: string | null;
  qrUrl: string | null;
  protocol: string | null;
  pacSimulated: boolean;
  firstInvoice: boolean;
  guaranteeUntil: Date | null;
  /** The snapshot's `installationValue` when the installation was waived by the promotion; otherwise null. */
  waivedInstallationValue: string | null;
  /** The customer's invoice page (`/factura/<id>?token=…`). */
  payLink: string;
}

export function invoiceHtml(v: InvoicePdfView): string {
  const title = `Factura electrónica ${v.fiscalNumber ? `${v.fiscalNumber} · ` : ""}${v.number}`;
  const rows = v.lines
    .map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${esc(qtyLabel(l.qty))}</td><td class="num">${esc(moneyLabel(l.unitPrice))}</td><td class="num">${esc(moneyLabel(l.amount))}</td></tr>`)
    .join("\n");
  const notes: string[] = [];
  if (v.firstInvoice && v.guaranteeUntil) {
    notes.push(`Garantía del primer mes: si cancelas antes del ${esc(dateLabel(v.guaranteeUntil))}, no pagas la mensualidad de este primer mes.`);
  }
  if (v.waivedInstallationValue) {
    notes.push(`Instalación sin costo por promoción (valor ${esc(moneyLabel(v.waivedInstallationValue))} más ITBMS).`);
  }
  const fiscal: string[] = [];
  if (v.cufe) fiscal.push(`CUFE: ${esc(v.cufe)}`);
  if (v.qrUrl) fiscal.push(`Consulta en la DGI: ${esc(v.qrUrl)}`);
  if (v.protocol) fiscal.push(`Protocolo de autorización: ${esc(v.protocol)}`);

  const body = `
<h1>${esc(title)}</h1>
<div class="box">
  <strong>${esc(v.receiver.company)}</strong><br>
  RUC ${esc(v.receiver.ruc)} DV ${esc(v.receiver.dv)}<br>
  <span class="muted">Fecha de emisión: ${esc(dateLabel(v.issuedAt))} · Vence el ${esc(dateLabel(dueDateOf(v.dueAt)))}</span>
</div>
<table>
  <thead><tr><th>Descripción</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Importe</th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>
<table class="totals">
  <tr><td>Subtotal</td><td class="num">${esc(moneyLabel(v.subtotal))}</td></tr>
  <tr><td>Descuentos</td><td class="num">${esc(moneyLabel(v.discount))}</td></tr>
  <tr><td>ITBMS (${esc(ratePercent(v.itbmsRate))} %)</td><td class="num">${esc(moneyLabel(v.itbms))}</td></tr>
  <tr class="grand"><td>Total</td><td class="num">${esc(moneyLabel(v.total))}</td></tr>
</table>
${notes.length ? `<div class="box">${notes.map((n) => `<p>${n}</p>`).join("")}</div>` : ""}
${fiscal.length ? `<div class="fiscal">${fiscal.map((f) => `<div>${f}</div>`).join("")}</div>` : ""}`;

  return page({ title, issuer: v.issuer, simulated: v.pacSimulated, body, footer: `Pagos: ${esc(v.payLink)}` });
}
