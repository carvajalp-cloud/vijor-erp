import { readFileSync } from "node:fs";

/** O4: HTML of the service form ("Formulario de atención"); Gotenberg renders it to PDF (letter, Spanish of Panamá). */
export interface VisitFormView {
  number: string;
  kindLabel: string;
  company: string;
  siteName: string | null;
  address: string;
  ticketNumber: string | null;
  technician: string;
  scheduledAt: Date;
  checkinAt: Date | null;
  checkoutAt: Date;
  summary: string | null;
  photos: string[];
  omittedPhotos: number;
  signature: { name: string; idNumber: string | null; image: string } | null;
  customerAbsent: boolean;
  /** Plan B: an installation renders the "Acta de instalación y recepción de servicio". */
  install?: { checks: { label: string; ok: boolean }[]; equipment: { type: string; name: string; serial: string | null }[] } | undefined;
}

const COMPANY = { name: "Vijor Networks, S.A.", web: "vijornetworks.com", email: "soporte@vijornetworks.com", phone: "+507 6569-0050" };

let logo: string | null | undefined;
function logoUrl(): string | null {
  if (logo !== undefined) return logo;
  try {
    logo = `data:image/png;base64,${readFileSync(new URL("../../assets/vijor-logo.png", import.meta.url)).toString("base64")}`;
  } catch {
    logo = null;
  }
  return logo;
}

export function esc(s: string | number | null | undefined): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const fmt = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "2-digit", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
const when = (d: Date | null) => (d ? fmt.format(d) : "—");

export function visitFormHtml(v: VisitFormView): string {
  const brand = logoUrl();
  const docTitle = v.install ? "Acta de instalación y recepción de servicio" : "Formulario de atención";
  const install = v.install
    ? `<h2>Lista de chequeo</h2><table>${v.install.checks.map((c) => `<tr><td class="k">${c.ok ? "✔ Sí" : "✘ No"}</td><td>${esc(c.label)}</td></tr>`).join("")}</table>
<h2>Equipos instalados</h2>${
        v.install.equipment.length
          ? `<table><tr><td class="k"><strong>Tipo</strong></td><td><strong>Equipo</strong></td><td><strong>Serie</strong></td></tr>${v.install.equipment.map((e) => `<tr><td class="k">${esc(e.type)}</td><td>${esc(e.name)}</td><td>${esc(e.serial ?? "—")}</td></tr>`).join("")}</table>`
          : `<p class="muted">No se registraron equipos en esta visita.</p>`
      }`
    : "";
  const acceptance = v.install
    ? `<p class="box">${v.signature ? "El cliente declara que recibió el servicio instalado y funcionando a su conformidad. Desde esta fecha inicia el servicio y su facturación según el contrato." : "El cliente no firmó el acta: el servicio queda instalado y la recepción conforme se confirmará con el cliente."}</p>`
    : "";
  const rows: [string, string][] = [
    ["Cliente", v.company],
    ["Sede", v.siteName ? `${v.siteName} · ${v.address}` : v.address],
    ["Servicio", v.kindLabel],
    ...(v.ticketNumber ? ([["Ticket", v.ticketNumber]] as [string, string][]) : []),
    ["Técnico", v.technician],
    ["Llegada", when(v.checkinAt)],
    ["Salida", when(v.checkoutAt)],
  ];
  const photos = v.photos.length
    ? `<h2>Evidencia fotográfica</h2><div class="grid">${v.photos.map((src) => `<img src="${src}" alt="Foto de la visita">`).join("")}</div>${
        v.omittedPhotos ? `<p class="muted">${v.omittedPhotos} foto${v.omittedPhotos === 1 ? "" : "s"} más quedan guardadas en el expediente del servicio.</p>` : ""
      }`
    : "";
  const sign = v.signature
    ? `<div class="sig"><img src="${v.signature.image}" alt="Firma del cliente"><div>${esc(v.signature.name)}${v.signature.idNumber ? ` · Cédula ${esc(v.signature.idNumber)}` : ""}</div><div class="muted">Firma de conformidad del cliente · ${esc(when(v.checkoutAt))}</div></div>`
    : `<p class="box">${v.customerAbsent ? "El cliente no estaba presente al cierre de la visita; el formulario se emite sin firma." : "Sin firma del cliente."}</p>`;
  return `<!doctype html>
<html lang="es-PA"><head><meta charset="utf-8"><title>${esc(docTitle)} ${esc(v.number)}</title>
<style>
  @page { size: letter; margin: 14mm; }
  body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11pt; line-height: 1.45; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #2E5BFF; padding-bottom: 8px; margin-bottom: 14px; }
  header img { height: 46px; }
  .brand { font-size: 19pt; font-weight: 800; } .brand .a { color: #2E5BFF; } .brand .b { color: #30098B; }
  .meta { text-align: right; font-size: 9.5pt; color: #475569; }
  h1 { font-size: 16pt; color: #30098B; margin: 0 0 4px; }
  h2 { font-size: 12pt; color: #30098B; margin: 16px 0 6px; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; } td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  td.k { width: 26%; color: #475569; font-size: 10pt; }
  .box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #f8fafc; white-space: pre-wrap; }
  .grid { display: flex; flex-wrap: wrap; gap: 8px; } .grid img { width: 48%; max-height: 300px; object-fit: contain; border: 1px solid #e2e8f0; border-radius: 6px; }
  .sig { margin-top: 10px; page-break-inside: avoid; } .sig img { height: 90px; display: block; border-bottom: 1px solid #0f172a; }
  .muted { color: #475569; font-size: 9.5pt; }
  footer { margin-top: 20px; border-top: 1px solid #e2e8f0; padding-top: 6px; font-size: 9pt; color: #475569; }
</style></head><body>
<header>
  <div>${brand ? `<img src="${brand}" alt="Vijor Networks">` : `<div class="brand"><span class="a">Vijor</span> <span class="b">Networks</span></div>`}</div>
  <div class="meta">${esc(docTitle)}<br><strong>${esc(v.number)}</strong></div>
</header>
<h1>${esc(docTitle)}${v.install ? "" : ` · ${esc(v.kindLabel)}`}</h1>
<table>${rows.map(([k, val]) => `<tr><td class="k">${esc(k)}</td><td>${esc(val)}</td></tr>`).join("")}</table>
<h2>Trabajo realizado</h2>
<div class="box">${esc(v.summary ?? "Sin detalle registrado por el técnico.")}</div>
${install}
${photos}
<h2>${v.install ? "Recepción conforme" : "Conformidad"}</h2>
${acceptance}
${sign}
<footer>${esc(COMPANY.name)} · ${esc(COMPANY.web)} · ${esc(COMPANY.email)}</footer>
</body></html>`;
}
