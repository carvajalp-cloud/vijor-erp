import type { QuoteLine } from "../../domain/quote.js";

import { dateLong, esc, money, page } from "./layout.js";

export interface QuoteView {
  number: string;
  createdAt: Date;
  validUntil: Date;
  company: string | null;
  contactName: string;
  phone: string | null;
  email: string | null;
  lines: QuoteLine[];
  subtotal: string;
  discount: string;
  discountPercent: string;
  itbms: string;
  total: string;
  monthlyTotal: string;
  oneTime: string;
  promoApplied: string | null;
}

export function quoteHtml(q: QuoteView): string {
  const rows = q.lines
    .map(
      (l) => `<tr><td>${esc(l.description)}<br><span class="muted small">${l.recurring ? "Mensual" : "Pago único"}</span></td><td class="num">${l.qty}</td><td class="num">${money(l.unitPrice)}</td><td class="num">${money(l.lineTotal)}</td></tr>`,
    )
    .join("");
  const body = `
<h1>Cotización ${esc(q.number)}</h1>
<p class="muted">Fecha: ${esc(dateLong(q.createdAt))} · Válida hasta: ${esc(dateLong(q.validUntil))}</p>
<div class="box"><strong>Para:</strong> ${esc(q.company ?? q.contactName)}<br>${esc(q.contactName)}${q.phone ? ` · ${esc(q.phone)}` : ""}${q.email ? ` · ${esc(q.email)}` : ""}</div>
<h2>Detalle</h2>
<table><thead><tr><th>Concepto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Total</th></tr></thead><tbody>${rows}</tbody></table>
<table class="totals"><tbody>
  <tr><td></td><td class="num">Subtotal</td><td class="num">${money(q.subtotal)}</td></tr>
  ${Number(q.discount) > 0 ? `<tr><td></td><td class="num">Descuento combo (${esc(q.discountPercent)} % sobre el plan de soporte)</td><td class="num">−${money(q.discount)}</td></tr>` : ""}
  <tr><td></td><td class="num">ITBMS (7 %)</td><td class="num">${money(q.itbms)}</td></tr>
  <tr class="grand"><td></td><td class="num">Primer pago</td><td class="num">${money(q.total)}</td></tr>
  <tr><td></td><td class="num">Mensualidad (ITBMS incluido)</td><td class="num"><strong>${money(q.monthlyTotal)}</strong></td></tr>
</tbody></table>
${q.promoApplied ? `<p class="small">Instalación sin costo por la promoción de primeros clientes, sujeta a contrato de 12 meses.</p>` : ""}
<h2>Condiciones</h2>
<ul class="small">
  <li>Precios en dólares (USD). ITBMS del 7 % incluido donde se indica.</li>
  <li>El plan de soporte cubre hasta la cantidad de usuarios indicada; cada usuario adicional se factura a ${esc("$15.00")} mensuales.</li>
  <li>El plan Conecta se cotiza por sede; el enlace de internet se cotiza aparte según la tecnología disponible.</li>
  <li>No incluye equipos, licencias ni cableado, salvo que figuren en el detalle.</li>
  <li>Contrato de 12 meses con firma digital. Cobro mensual automático por tarjeta, ACH o Yappy.</li>
  <li>Esta cotización no constituye contrato; el servicio inicia con la firma del contrato y la instalación.</li>
</ul>
<p>Para aceptar, usa el enlace que te enviamos o escríbenos al +507 6112-4242.</p>`;
  return page(`Cotización ${q.number}`, body);
}
