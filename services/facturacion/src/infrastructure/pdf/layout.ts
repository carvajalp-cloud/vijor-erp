import { Decimal } from "decimal.js";

/**
 * Shared HTML skeleton of the facturacion PDFs (simulated PAC mode only; in real mode the customer PDF is the PAC's
 * CAFE, §6.3). Every value is escaped; no amount is written here: they all come from the document row.
 */

export const SIMULATED_BANNER = "DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL";

export interface PdfIssuer {
  name: string;
  ruc: string;
  dv: string;
  address: string;
}

export interface PdfReceiver {
  company: string;
  ruc: string;
  dv: string;
}

export function esc(s: string | number | null | undefined): string {
  return (s === null || s === undefined ? "" : String(s))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** "1234.5" → "$1,234.50"; "-45.25" → "-$45.25" (decimal.js, half-up to the cent; no locale API). */
export function moneyLabel(amount: string): string {
  const v = new Decimal(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const [int = "0", dec = "00"] = v.abs().toFixed(2).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${v.isNegative() && !v.isZero() ? "-" : ""}$${grouped}.${dec}`;
}

/** "1.0000" → "1"; "0.5000" → "0.5". */
export function qtyLabel(qty: string): string {
  return new Decimal(qty).toDecimalPlaces(4).toString();
}

/** An ITBMS rate as a percent: "0.0700" → "7". */
export function ratePercent(rate: string): string {
  return new Decimal(rate).mul(100).toDecimalPlaces(2).toString();
}

export function issuerLine(i: PdfIssuer): string {
  return `${esc(i.name)} · RUC ${esc(i.ruc)} DV ${esc(i.dv)} · ${esc(i.address)}`;
}

export function page(x: { title: string; issuer: PdfIssuer; simulated: boolean; body: string; footer: string }): string {
  const banner = x.simulated ? `<div class="banner">${esc(SIMULATED_BANNER)}</div>` : "";
  return `<!doctype html>
<html lang="es-PA"><head><meta charset="utf-8"><title>${esc(x.title)}</title>
<style>
  @page { size: letter; }
  body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11pt; line-height: 1.45; margin: 0; }
  .banner { background: #b91c1c; color: #fff; font-weight: 800; text-align: center; padding: 8px; letter-spacing: 0.05em; margin-bottom: 12px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #2E5BFF; padding-bottom: 10px; margin-bottom: 16px; }
  .brand { font-size: 20pt; font-weight: 800; letter-spacing: -0.5px; }
  .brand .a { color: #2E5BFF; } .brand .b { color: #30098B; }
  .meta { text-align: right; font-size: 9.5pt; color: #475569; max-width: 60%; }
  h1 { font-size: 15pt; color: #30098B; margin: 0 0 6px; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  th { background: #eef2ff; font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.03em; color: #30098B; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  .totals { width: 50%; margin-left: auto; }
  .totals td { border: none; padding: 3px 8px; }
  .totals tr.grand td { font-weight: 800; font-size: 12.5pt; color: #30098B; border-top: 2px solid #2E5BFF; }
  .box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin: 10px 0; background: #f8fafc; }
  .muted { color: #475569; font-size: 9.5pt; }
  .fiscal { font-size: 9pt; word-break: break-all; }
  footer { margin-top: 22px; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 9pt; color: #475569; }
</style></head>
<body>
${banner}
<header>
  <div><div class="brand"><span class="a">Vijor</span> <span class="b">Networks</span></div></div>
  <div class="meta">${issuerLine(x.issuer)}</div>
</header>
${x.body}
<footer>${x.footer}</footer>
</body></html>`;
}
