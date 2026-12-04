import type { ProposalLine } from "../../domain/proposal.js";

import { dateLong, esc, money, page, pct } from "./layout.js";

export interface ProposalView {
  number: string;
  title: string;
  issuedAt: Date;
  validUntil: Date | null;
  company: string | null;
  contactName: string;
  contactRole: string | null;
  lines: ProposalLine[];
  taxRate: string;
  subtotal: string;
  tax: string;
  total: string;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  notes: string | null;
  approvedByName: string | null;
  draft: boolean;
}

const KIND: Record<string, string> = { equipo: "Equipo", licencia: "Licencia", servicio: "Servicio", mano_obra: "Mano de obra", otro: "Otro" };

/** Project proposal PDF (Spanish of Panamá, "tú"). Costs and margin never appear: only prices. */
export function proposalHtml(v: ProposalView): string {
  const rows = v.lines
    .map(
      (l, i) => `<tr>
  <td>${i + 1}</td>
  <td>${esc(l.description)}${l.sku ? `<div class="small muted">${esc(l.sku)}</div>` : ""}<div class="small muted">${esc(KIND[l.kind] ?? l.kind)}${l.taxable ? "" : " · exento de ITBMS"}</div></td>
  <td class="num">${esc(l.qty)}</td>
  <td class="num">${money(l.unitPrice)}</td>
  <td class="num">${money(l.lineTotal)}</td>
</tr>`,
    )
    .join("\n");
  const body = `
${v.draft ? `<div class="box"><strong>BORRADOR — sin aprobar.</strong> Este documento no es una oferta hasta que Vijor Networks lo apruebe.</div>` : ""}
<h1>Propuesta ${esc(v.number)}</h1>
<p class="muted">Emitida el ${esc(dateLong(v.issuedAt))}${v.validUntil ? ` · válida hasta el ${esc(dateLong(v.validUntil))}` : ""}</p>
<div class="box">
  <strong>${esc(v.company ?? v.contactName)}</strong><br>
  ${v.company ? `Atención: ${esc(v.contactName)}${v.contactRole ? `, ${esc(v.contactRole)}` : ""}` : ""}
</div>
<h2>${esc(v.title)}</h2>
<table>
  <thead><tr><th>#</th><th>Descripción</th><th class="num">Cant.</th><th class="num">Precio unitario</th><th class="num">Total</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<table class="totals" style="width:45%;margin-left:auto">
  <tr><td>Subtotal</td><td class="num">${money(v.subtotal)}</td></tr>
  <tr><td>ITBMS (${pct(v.taxRate)} %)</td><td class="num">${money(v.tax)}</td></tr>
  <tr class="grand"><td>Total</td><td class="num">${money(v.total)}</td></tr>
</table>
${v.paymentTerms ? `<h2>Forma de pago</h2><p>${esc(v.paymentTerms)}</p>` : ""}
${v.deliveryTerms ? `<h2>Entrega e instalación</h2><p>${esc(v.deliveryTerms)}</p>` : ""}
${v.notes ? `<h2>Notas</h2><p style="white-space:pre-wrap">${esc(v.notes)}</p>` : ""}
<h2>Condiciones</h2>
<ul class="small">
  <li>Precios en dólares de los Estados Unidos (USD). El ITBMS se calcula sobre las líneas gravadas.</li>
  <li>Los precios de equipos y licencias dependen de la disponibilidad del fabricante y pueden cambiar después de la fecha de validez.</li>
  <li>La garantía de los equipos es la del fabricante; Vijor Networks gestiona el reclamo por ti.</li>
</ul>
<div class="sig"><div>Aprobado por Vijor Networks${v.approvedByName ? `<br>${esc(v.approvedByName)}` : ""}</div><div>Aceptado por el cliente<br>Nombre, firma y fecha</div></div>`;
  return page(`Propuesta ${v.number}`, body, v.number);
}
