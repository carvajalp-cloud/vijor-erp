import { dateLabel, dueDateOf } from "../../domain/time.js";

import { type PdfIssuer, type PdfReceiver, esc, moneyLabel, page, qtyLabel, ratePercent } from "./layout.js";

export interface InvoicePdfLine {
  description: string;
  qty: string;
  unitPrice: string;
  amount: string;
  /** A4 (Phase 9): a services line, printed in its block (one-time or monthly); absent = the usual single table. */
  section?: "nrc" | "mrc" | undefined;
}

/** A4: the block of a services line, from its ref (`servicio_unico*` = one-time; `servicio*` = monthly). */
export function serviceSectionOf(ref: string, source: string): "nrc" | "mrc" | undefined {
  if (source !== "servicios") return undefined;
  return ref.startsWith("servicio_unico") ? "nrc" : "mrc";
}

const NRC_TITLE = "Pago único (NRC): instalación y equipos, se paga una sola vez";
const MRC_TITLE = "Pago mensual (MRC): se cobra cada mes durante el contrato";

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
  const row = (l: InvoicePdfLine) => `<tr><td>${esc(l.description)}</td><td class="num">${esc(qtyLabel(l.qty))}</td><td class="num">${esc(moneyLabel(l.unitPrice))}</td><td class="num">${esc(moneyLabel(l.amount))}</td></tr>`;
  const head = `<thead><tr><th>Descripción</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Importe</th></tr></thead>`;
  const sectioned = v.lines.some((l) => l.section);
  // A4: NRC and MRC never mix — one table per block, then the other lines (if any)
  const tables = sectioned
    ? (
        [
          [NRC_TITLE, v.lines.filter((l) => l.section === "nrc")],
          [MRC_TITLE, v.lines.filter((l) => l.section === "mrc")],
          ["Otros cargos", v.lines.filter((l) => !l.section)],
        ] as const
      )
        .filter(([, ls]) => ls.length > 0)
        .map(([t, ls]) => `<h2>${esc(t)}</h2>\n<table>\n  ${head}\n  <tbody>\n${ls.map(row).join("\n")}\n  </tbody>\n</table>`)
        .join("\n")
    : `<table>\n  ${head}\n  <tbody>\n${v.lines.map(row).join("\n")}\n  </tbody>\n</table>`;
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
${tables}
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
