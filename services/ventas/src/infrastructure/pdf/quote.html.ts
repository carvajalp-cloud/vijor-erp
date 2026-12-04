import type { PriceTerms } from "@vijor/events";

import { CONTRACT_TEMPLATE_VERSION } from "../../domain/contract.js";
import { type QuoteLine, type QuoteSplit, itemsOf } from "../../domain/quote.js";

import { CONCESSION_TEXT, DELIVERY_REVIEW_BUSINESS_DAYS, LINK_CLAIM_RESPONSE_BUSINESS_DAYS, WORKMANSHIP_WARRANTY_DAYS, linkModalities } from "./contract.html.js";
import { dateLong, dateTimeLong, dateWithWeekday, esc, money, page, pct } from "./layout.js";

/** D12: printed in the quote footer while the template's conditions are pending the lawyer's review. */
export const QUOTE_LEGAL_FOOTER = `Condiciones pendientes de revisión de abogado (plantilla ${CONTRACT_TEMPLATE_VERSION})`;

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
  /** A3: one-time and monthly apart, each with ITBMS (quoteSplit of the stored values) */
  split: QuoteSplit;
  promoApplied: string | null;
  /** A1 */
  kind: "plan" | "visita_extra";
  priceTerms: PriceTerms | null;
  extraVisit: { ticketNumber: string | null; scheduledAt: Date; visitsIncluded: number; acceptBy: Date } | null;
  /** A2: the Conecta sites of the quote (its request); the ones in priceTerms.internetLinks have a resold link. */
  internetSites: string[];
}

const li = (s: string) => `<li>${s}</li>`;

function planConditions(q: QuoteView, rate: string): string[] {
  const t = q.priceTerms;
  // the support-plan conditions need the snapshot; a pre-A1 quote (no snapshot) prints only the general ones
  const hasSupport = !!t?.supportPlan;
  const hasConecta = q.lines.some((l) => l.code === (t?.internetPlan?.code ?? "conecta"));
  const items = itemsOf(t);
  // A3: a service = support, Conecta or a monthly line; without one the quote is a one-time sale
  const service = hasSupport || hasConecta || items.monthly.length > 0;
  const out: string[] = [Number(rate) === 0 ? "Precios en dólares (USD), sin ITBMS." : `Precios en dólares (USD). ITBMS del ${esc(rate)} % incluido donde se indica.`];
  if (hasSupport && t?.extraUserPrice) {
    out.push(`El plan de soporte cubre hasta la cantidad de usuarios indicada; cada usuario adicional se factura a ${esc(money(t.extraUserPrice))} mensuales más ITBMS.`);
  }
  if (hasSupport && t?.supportPlan) {
    const visits = `Incluye ${t.supportPlan.visitsIncluded} visita(s) en sitio al mes; la visita de mantenimiento preventivo cuenta como una de ellas y las visitas no usadas no se acumulan. Cualquier otra visita en sitio, incluida la que se necesite para atender una falla, es una visita adicional: `;
    out.push(
      t.extraVisitPrice
        ? `${visits}te la cotizamos antes a ${esc(money(t.extraVisitPrice))} más ITBMS y solo la hacemos si la aceptas.`
        : `${visits}te la cotizamos antes y solo la hacemos si la aceptas.`,
    );
  }
  if (hasConecta) {
    out.push("Conecta es internet gestionado por sede: router o firewall y punto de acceso wifi en comodato, monitoreo del enlace y gestión de los reclamos ante el proveedor del enlace.");
    // A2: two modalities per site. A quote without its site list (older rows) is read as "own link everywhere".
    const { resold, own } = linkModalities(q.internetSites, t);
    const where = (sites: string[]) => (sites.length > 1 && sites.length === q.internetSites.length ? "En todas tus sedes" : `En ${sites.length === 1 ? "la sede" : "las sedes"} ${esc(sites.join("; "))}`);
    if (resold.length > 0) {
      out.push(
        `${where(resold.map((l) => l.site))}, el enlace de internet te lo provee Vijor Networks como revendedor autorizado (${CONCESSION_TEXT}), con la velocidad y el operador que indica el detalle. Sus niveles de servicio son los que ofrece ese operador y Vijor Networks gestiona por ti los reclamos ante él. El enlace se factura cada mes con tu mensualidad y no lleva el descuento combo.`,
      );
      out.push(
        "El enlace tiene el mismo plazo de 12 meses del contrato. Si lo terminas antes, pagas por él lo menor entre las mensualidades del enlace que falten y la penalidad que el operador nos cobre por esa sede (con su comprobante), más la instalación del enlace que falte por amortizar; no hay cargo si lo terminas por fallas reiteradas del operador o por un incumplimiento nuestro.",
      );
      out.push(
        "Te trasladamos en la factura siguiente los créditos por fallas que el operador nos reconozca; no damos créditos propios por el enlace. Los equipos del operador (ONT, módem o antena) son suyos: los cuidas y se devuelven al terminar.",
      );
      out.push(
        `Respondemos tus reclamos sobre el enlace en un máximo de ${LINK_CLAIM_RESPONSE_BUSINESS_DAYS} días hábiles; si no quedas conforme, puedes acudir a la ASEP. Las condiciones completas están en el contrato.`,
      );
    }
    if (own.length > 0 || q.internetSites.length === 0) {
      out.push(
        `${own.length > 0 ? where(own) : "En tus sedes"}, el enlace de internet es tuyo: lo contratas y lo pagas directamente con tu proveedor de internet, y Vijor Networks lo gestiona. Ese enlace no lo factura Vijor Networks, que tampoco garantiza su velocidad.`,
      );
    }
  }
  if (items.all.length > 0) {
    const billing = [
      items.oneTime.length > 0 ? "los de pago único se facturan una sola vez, con la primera factura" : "",
      items.monthly.length > 0 ? "los mensuales, cada mes con tu mensualidad" : "",
    ]
      .filter(Boolean)
      .join("; ");
    out.push(`Otros productos y servicios: el precio es el del detalle, más ITBMS, y no llevan el descuento combo; ${billing}.`);
    out.push(
      `Entregamos en la sede que acordemos; tienes ${DELIVERY_REVIEW_BUSINESS_DAYS} días hábiles para avisarnos un faltante o un defecto. Los equipos pasan a ser tuyos al entregarlos y tienen la garantía de su fabricante, que gestionamos por ti; los trabajos de instalación tienen ${WORKMANSHIP_WARRANTY_DAYS} días de garantía. Solo aceptamos devoluciones por defectos.`,
    );
    if (hasSupport || hasConecta) out.push("La garantía del primer mes no cubre los otros productos y servicios.");
    if (items.all.some((i) => i.kind === "licencias")) out.push("Las licencias se rigen además por los términos de su fabricante (por ejemplo, Microsoft).");
  }
  out.push("No incluye la compra de equipos, licencias ni cableado, salvo que figuren en el detalle.");
  if (service) {
    out.push("Contrato de 12 meses con firma electrónica: los precios de esta cotización se mantienen durante los 12 meses del contrato, te avisamos 60 días antes del vencimiento y no renovar no tiene cargo.");
    out.push("Pago mensual por tarjeta, ACH o Yappy, con factura electrónica.");
    out.push("Esta cotización no constituye contrato; el servicio inicia con la firma del contrato y la instalación.");
  } else {
    out.push("Contrato con firma electrónica. Pagas con la primera factura, por tarjeta, ACH o Yappy, con factura electrónica.");
    out.push("Esta cotización no constituye contrato; la entrega se coordina después de la firma del contrato.");
  }
  return out;
}

function rowsOf(lines: QuoteLine[]): string {
  return lines
    .map(
      (l) =>
        `<tr><td>${esc(l.description)}<br><span class="muted small">${l.recurring ? "Mensual" : "Pago único"}</span></td><td class="num">${l.qty}</td><td class="num">${money(l.unitPrice)}</td><td class="num">${money(l.lineTotal)}</td></tr>`,
    )
    .join("");
}

/** A3: the one-time and the monthly parts apart, each with its ITBMS (only the parts that are not zero). */
function splitHtml(q: QuoteView): string {
  const rows = [
    Number(q.split.oneTime.total) > 0 ? ["Pago único (con la primera factura)", q.split.oneTime] : null,
    Number(q.split.monthly.total) > 0 ? ["Mensualidad", q.split.monthly] : null,
  ].filter((r): r is [string, QuoteSplit["monthly"]] => r !== null);
  if (rows.length === 0) return "";
  const body = rows.map(([label, x]) => `<tr><td>${esc(label)}</td><td class="num">${money(x.subtotal)}</td><td class="num">${money(x.itbms)}</td><td class="num">${money(x.total)}</td></tr>`).join("");
  return `<h2>Resumen de pagos</h2>
<table><thead><tr><th>Pago</th><th class="num">Antes de ITBMS</th><th class="num">ITBMS</th><th class="num">Total</th></tr></thead><tbody>${body}</tbody></table>`;
}

function recipient(q: QuoteView): string {
  return `<div class="box"><strong>Para:</strong> ${esc(q.company ?? q.contactName)}<br>${esc(q.contactName)}${q.phone ? ` · ${esc(q.phone)}` : ""}${q.email ? ` · ${esc(q.email)}` : ""}</div>`;
}

function extraVisitHtml(q: QuoteView, rate: string): string {
  const x = q.extraVisit!;
  const ticket = x.ticketNumber ?? "de soporte";
  return `
<h1>Cotización ${esc(q.number)} · Visita adicional en sitio</h1>
<p class="muted">Fecha: ${esc(dateLong(q.createdAt))} · Válida hasta: ${esc(dateTimeLong(x.acceptBy))}</p>
${recipient(q)}
<h2>Detalle</h2>
<table><thead><tr><th>Concepto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Total</th></tr></thead><tbody>${rowsOf(q.lines)}</tbody></table>
<table class="totals"><tbody>
  <tr><td></td><td class="num">Subtotal</td><td class="num">${money(q.subtotal)}</td></tr>
  <tr><td></td><td class="num">ITBMS (${esc(rate)} %)</td><td class="num">${money(q.itbms)}</td></tr>
  <tr class="grand"><td></td><td class="num">Total (pago único)</td><td class="num">${money(q.total)}</td></tr>
</tbody></table>
<h2 class="page-break">Condiciones</h2>
<ul class="small">
${[
  `Visita en sitio adicional a las ${x.visitsIncluded} visita(s) incluida(s) en tu plan este mes, para el ticket ${esc(ticket)}, agendada para el ${esc(dateWithWeekday(x.scheduledAt))}.`,
  `Precio en dólares (USD), más ITBMS del ${esc(rate)} %. Es un pago único.`,
  `La hacemos solo si la aceptas antes del ${esc(dateTimeLong(x.acceptBy))}. Si no la aceptas, no la hacemos y seguimos con tu ticket de forma remota.`,
  "Si la visita se cancela o no se puede hacer, no se cobra.",
  "Para aceptarla o decirnos que no la necesitas, usa el enlace que te enviamos.",
]
  .map(li)
  .join("\n")}
</ul>`;
}

export function quoteHtml(q: QuoteView): string {
  const rate = pct(q.priceTerms?.itbmsRate ?? "0.07");
  if (q.kind === "visita_extra" && q.extraVisit) {
    return page(`Cotización ${q.number}`, extraVisitHtml(q, rate), QUOTE_LEGAL_FOOTER);
  }
  const body = `
<h1>Cotización ${esc(q.number)}</h1>
<p class="muted">Fecha: ${esc(dateLong(q.createdAt))} · Válida hasta: ${esc(dateLong(q.validUntil))}</p>
${recipient(q)}
<h2>Detalle</h2>
<table><thead><tr><th>Concepto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Total</th></tr></thead><tbody>${rowsOf(q.lines)}</tbody></table>
<table class="totals"><tbody>
  <tr><td></td><td class="num">Subtotal</td><td class="num">${money(q.subtotal)}</td></tr>
  ${Number(q.discount) > 0 ? `<tr><td></td><td class="num">Descuento combo (${esc(q.discountPercent)} % sobre el plan de soporte)</td><td class="num">−${money(q.discount)}</td></tr>` : ""}
  <tr><td></td><td class="num">ITBMS (${esc(rate)} %)</td><td class="num">${money(q.itbms)}</td></tr>
  <tr class="grand"><td></td><td class="num">${Number(q.monthlyTotal) > 0 ? "Primer pago" : "Total (pago único)"}</td><td class="num">${money(q.total)}</td></tr>
  ${Number(q.monthlyTotal) > 0 ? `<tr><td></td><td class="num">Mensualidad (ITBMS incluido)</td><td class="num"><strong>${money(q.monthlyTotal)}</strong></td></tr>` : ""}
</tbody></table>
${splitHtml(q)}
${q.promoApplied ? `<p class="small">Instalación sin costo por la promoción de primeros clientes, sujeta a contrato de 12 meses.</p>` : ""}
<h2 class="page-break">Condiciones</h2>
<ul class="small">
${planConditions(q, rate).map(li).join("\n")}
</ul>
<p>Para aceptar, usa el enlace que te enviamos o escríbenos al +507 6112-4242.</p>`;
  return page(`Cotización ${q.number}`, body, QUOTE_LEGAL_FOOTER);
}
