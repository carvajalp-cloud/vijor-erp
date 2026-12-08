import { Decimal } from "decimal.js";

/** Shared HTML skeleton for ventas PDFs (quotes, contracts). Brand colours of the brief; Spanish of Panamá. */
export const COMPANY = {
  name: "Vijor Networks, S.A.",
  ruc: "RUC 155586305-2-2014 DV 26",
  address: "San Francisco, Ciudad de Panamá, República de Panamá",
  phone: "+507 6112-4242",
  email: "ventas@vijornetworks.com",
  web: "vijornetworks.com",
};

export function esc(s: string | number | null | undefined): string {
  return (s === null || s === undefined ? "" : String(s))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A4: "US$124.12" — the amounts of the 2027 services are always written with the currency and their period. */
export function usdMoney(amount: string | number): string {
  return `US${money(amount)}`;
}

export function money(amount: string | number): string {
  const n = typeof amount === "number" ? amount : Number(amount);
  return `$${n.toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function dateLong(d: Date): string {
  return new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "long", year: "numeric" }).format(d);
}

export function dateTime(d: Date): string {
  return new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
}

/** A1: "viernes, 13 de noviembre de 2026" (Panamá time). */
export function dateWithWeekday(d: Date): string {
  return new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
}

/** A1: "viernes, 13 de noviembre de 2026, 9:00 a. m." (Panamá time). */
export function dateTimeLong(d: Date): string {
  return new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(d);
}

/** A1: a rate or percent as printed: "0.07" (rate) → "7"; percent strings pass through `pctOf`. */
export function pct(rate: string): string {
  return new Decimal(rate).mul(100).toDecimalPlaces(2).toString();
}

/** "10.00" → "10"; "12.50" → "12.5" (a percent already in percent units). */
export function pctOf(percent: string): string {
  return new Decimal(percent).toDecimalPlaces(2).toString();
}

export function page(title: string, body: string, footerNote = ""): string {
  return `<!doctype html>
<html lang="es-PA"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  @page { size: letter; }
  body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11.5pt; line-height: 1.5; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #2E5BFF; padding-bottom: 10px; margin-bottom: 18px; }
  .brand { font-size: 20pt; font-weight: 800; letter-spacing: -0.5px; }
  .brand .a { color: #2E5BFF; } .brand .b { color: #30098B; }
  .meta { text-align: right; font-size: 9.5pt; color: #475569; }
  h1 { font-size: 17pt; color: #30098B; margin: 0 0 6px; }
  h2 { font-size: 12.5pt; color: #30098B; margin: 18px 0 6px; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  th { background: #eef2ff; font-size: 10pt; text-transform: uppercase; letter-spacing: 0.03em; color: #30098B; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  .totals td { border: none; padding: 3px 8px; }
  .totals tr.grand td { font-weight: 800; font-size: 13pt; color: #30098B; border-top: 2px solid #2E5BFF; }
  .box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin: 8px 0; background: #f8fafc; }
  .muted { color: #475569; font-size: 10pt; }
  .small { font-size: 9.5pt; }
  ol, ul { padding-left: 20px; } li { margin: 3px 0; }
  .page-break { page-break-before: always; }
  footer { margin-top: 24px; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 9pt; color: #475569; }
  .sig { display: flex; gap: 40px; margin-top: 30px; } .sig div { flex: 1; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10pt; }
</style></head>
<body>
<header>
  <div><div class="brand"><span class="a">Vijor</span> <span class="b">Networks</span></div><div class="muted">Connecting Latin America</div></div>
  <div class="meta">${esc(COMPANY.name)}<br>${esc(COMPANY.ruc)}<br>${esc(COMPANY.address)}<br>${esc(COMPANY.phone)} · ${esc(COMPANY.email)}</div>
</header>
${body}
<footer>${esc(COMPANY.name)} · ${esc(COMPANY.web)} · ${esc(COMPANY.phone)}${footerNote ? ` · ${esc(footerNote)}` : ""}</footer>
</body></html>`;
}
