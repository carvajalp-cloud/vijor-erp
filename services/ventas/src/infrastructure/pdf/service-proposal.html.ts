import type { ServicesTerms } from "@vijor/events";

import { brandAssets } from "./brand.js";
import { COMPANY, dateLong, esc, usdMoney } from "./layout.js";

/**
 * A4 (Phase 9, ADR-0018): the PDF of a 2027 services proposal. Brand blue #2E5BFF and purple #30098B, Poppins titles,
 * Inter text, the Vijor logo. MRC table first, NRC table second, each with subtotal, ITBMS and total; a box with the
 * first payment and the 12-month value, formulas in sight. Never the carrier, a speed or an SLA credit; time promises
 * only behind their flags. Legal texts pending the lawyer's review.
 */
export interface ServiceProposalView {
  number: string;
  issuedAt: Date;
  validUntil: Date;
  company: string | null;
  contactName: string;
  services: ServicesTerms;
  /** one line per service code, from the catalogue */
  summaries: Readonly<Record<string, { name: string; summary: string }>>;
  seller: { name: string | null; email: string | null; phone: string | null };
  flags: { asistente_whatsapp_24_7: boolean; reporte_mensual_automatico: boolean };
  draft: boolean;
}

export const PENDING_LAWYER = "pendiente revisión de abogado";
/** Owner, 2026-12-08: 12-month term, gateway in comodato, fixed early-cancellation charge. */
export const legalTexts = (s: Pick<ServicesTerms, "termMonths" | "earlyCancellationFee" | "conditions">) =>
  s.conditions
    ? {
        // A5 (Phase 10): the 2027 page's conditions
        comodato: `El equipo te lo prestamos y lo devuelves al terminar (si no, se cobra a ${usdMoney(s.conditions.equipmentReplacementFee)} más ITBMS). Garantía de ${s.conditions.guaranteeDays} días: si no te convence, cancelas sin penalidad. Si cancelas después y antes de ${s.termMonths} meses, pagas las mensualidades que falten${s.conditions.nrcInstallments > 1 ? ", las cuotas de instalación pendientes" : ""}${s.conditions.firstMonthFree ? " y el mes del bono" : ""}.`,
        plazo: `Contrato de ${s.termMonths} meses desde la instalación; después sigue mes a mes y cancelas avisando con ${s.conditions.noticeDays} días.${s.conditions.nrcInstallments > 1 ? ` Instalación en ${s.conditions.nrcInstallments} cuotas sin recargo.` : ""}${s.conditions.firstMonthFree ? " Bono: el primer mes va gratis." : ""}`,
      }
    : {
        comodato: `El gateway queda en comodato. Si terminas antes de ${s.termMonths} meses, lo devuelves y pagas un cargo por cancelación anticipada de ${usdMoney(s.earlyCancellationFee)} más ITBMS.`,
        plazo: `Contrato de ${s.termMonths} meses.`,
      };

const ORDER = ["vigilado", "respaldo", "seguridad", "asistente_365", "microsoft_365", "wifi_resenas", "internet_vijor", "internet_empresarial", "instalacion", "equipo"];

/** What the customer gets with each service, in one line (time promises only with their flag ON). */
export function serviceLines(v: Pick<ServiceProposalView, "services" | "summaries" | "flags">): { name: string; text: string }[] {
  const codes = new Set(v.services.lines.map((l) => l.code));
  return ORDER.filter((c) => codes.has(c) && v.summaries[c]).map((c) => {
    const s = v.summaries[c]!;
    let text = s.summary;
    if (c === "vigilado" && v.flags.reporte_mensual_automatico) text = `${text} Cada mes recibes un reporte automático.`;
    if (c === "asistente_365" && v.flags.asistente_whatsapp_24_7) text = `${text} El asistente responde 24/7.`;
    return { name: s.name, text };
  });
}

function table(s: ServicesTerms, type: "mrc" | "nrc"): string {
  const b = s[type];
  const rows = s.lines
    .filter((l) => l.chargeType === type)
    .map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${l.qty}</td><td class="num">${usdMoney(l.unitPrice)}</td><td class="num">${usdMoney(l.lineTotal)}</td></tr>`)
    .join("");
  const period = type === "mrc" ? "al mes" : "una sola vez";
  const disc = Number(b.discount) > 0 ? `<tr class="t"><td colspan="3">Descuento</td><td class="num">−${usdMoney(b.discount)}</td></tr>` : "";
  return `<table>
<thead><tr><th>Servicio</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Total</th></tr></thead>
<tbody>${rows}${disc}
<tr class="t"><td colspan="3">Subtotal</td><td class="num">${usdMoney(b.taxable)}</td></tr>
<tr class="t"><td colspan="3">ITBMS (7 %)</td><td class="num">${usdMoney(b.itbms)}</td></tr>
<tr class="t grand"><td colspan="3">Total</td><td class="num">${usdMoney(b.total)} ${period}</td></tr>
</tbody></table>`;
}

export function serviceProposalHtml(v: ServiceProposalView): string {
  const s = v.services;
  const { logo, css } = brandAssets();
  const legal = legalTexts(s);
  const items = serviceLines(v)
    .map((x) => `<li><strong>${esc(x.name)}:</strong> ${esc(x.text)}</li>`)
    .join("");
  const contact = [v.seller.name, v.seller.phone, v.seller.email].filter(Boolean).map((x) => esc(x)).join(" · ");
  return `<!doctype html>
<html lang="es-PA"><head><meta charset="utf-8"><title>Propuesta ${esc(v.number)}</title>
<style>
${css}
  @page { size: letter; margin: 16mm 14mm; }
  body { font-family: "Inter", "Segoe UI", Arial, sans-serif; color: #0f172a; font-size: 10.5pt; line-height: 1.5; margin: 0; }
  h1, h2, .poppins { font-family: "Poppins", "Inter", Arial, sans-serif; color: #30098B; }
  h1 { font-size: 19pt; font-weight: 700; margin: 0 0 4px; }
  h2 { font-size: 12.5pt; font-weight: 600; margin: 18px 0 6px; padding-bottom: 3px; border-bottom: 2px solid #2E5BFF; }
  header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
  header img { height: 46px; }
  .meta { text-align: right; font-size: 9pt; color: #475569; }
  .draft { color: #b91c1c; font-weight: 700; }
  .lead { font-size: 10pt; color: #475569; margin: 0 0 10px; }
  .badge { display: inline-block; background: #2E5BFF; color: #fff; border-radius: 999px; padding: 3px 12px; font-weight: 600; font-size: 10pt; }
  ul { padding-left: 18px; margin: 6px 0; } li { margin: 3px 0; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0; }
  th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid #e2e8f0; }
  th { background: #eef2ff; color: #30098B; font-size: 9pt; text-transform: uppercase; letter-spacing: .03em; }
  .num { text-align: right; white-space: nowrap; }
  tr.t td { border: none; padding: 2px 8px; }
  tr.grand td { font-weight: 700; color: #30098B; border-top: 2px solid #2E5BFF; font-size: 11.5pt; padding-top: 5px; }
  .explain { font-size: 9.5pt; color: #475569; margin: 0 0 4px; }
  .box { border: 2px solid #2E5BFF; border-radius: 10px; padding: 10px 14px; margin: 14px 0; background: #f5f7ff; }
  .box p { margin: 3px 0; }
  .legal { font-size: 8.5pt; color: #475569; margin-top: 14px; }
  footer { margin-top: 18px; border-top: 1px solid #e2e8f0; padding-top: 6px; font-size: 8.5pt; color: #475569; }
</style></head>
<body>
<header>
  ${logo ? `<img src="${logo}" alt="Vijor Networks">` : `<div class="poppins" style="font-size:20pt;font-weight:700"><span style="color:#2E5BFF">Vijor</span> Networks</div>`}
  <div class="meta">Propuesta ${esc(v.number)}${v.draft ? ` · <span class="draft">BORRADOR</span>` : ""}<br>Fecha: ${esc(dateLong(v.issuedAt))}<br>Válida hasta: ${esc(dateLong(v.validUntil))} (15 días)</div>
</header>
<h1>Propuesta de servicios</h1>
<p class="lead">Para ${esc(v.company ?? v.contactName)}${v.company ? `, atención ${esc(v.contactName)}` : ""}</p>
${s.usesOwnInternet ? `<p><span class="badge">Funciona con tu internet actual</span></p>` : ""}
<h2>Lo que recibes</h2>
<ul>${items}</ul>
<h2>Pago mensual (MRC)</h2>
<p class="explain">Pago mensual (MRC): se cobra cada mes durante el contrato.</p>
${table(s, "mrc")}
<h2>Pago único (NRC)</h2>
<p class="explain">Pago único (NRC): instalación y equipos, se paga una sola vez.</p>
${table(s, "nrc")}
<div class="box">
  <p><strong>Primer pago = pago único + primer mes:</strong> ${usdMoney(s.nrc.total)} + ${usdMoney(s.mrc.total)} = <strong>${usdMoney(s.firstPayment)}</strong></p>
  <p><strong>Total del contrato a ${s.termMonths} meses:</strong> ${usdMoney(s.nrc.total)} + ${s.termMonths} × ${usdMoney(s.mrc.total)} = <strong>${usdMoney(s.contractValue)}</strong></p>
  <p class="explain">Pagas ${usdMoney(s.mrc.total)} al mes y ${usdMoney(s.nrc.total)} una sola vez. Todos los montos incluyen ITBMS.</p>
</div>
<h2>Tu contacto en Vijor</h2>
<p>${contact || esc(COMPANY.phone)}</p>
<div class="legal">
  <p><strong>Condiciones (${PENDING_LAWYER}):</strong> ${esc(legal.plazo)} ${esc(legal.comodato)}</p>
</div>
<footer>${esc(COMPANY.name)} · ${esc(COMPANY.ruc)} · ${esc(COMPANY.web)} · ${esc(COMPANY.phone)}</footer>
</body></html>`;
}
