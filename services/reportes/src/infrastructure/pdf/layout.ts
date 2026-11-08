/**
 * HTML skeleton of the monthly report PDF (CONTRACT §9): letter size, brand blue #2E5BFF / purple #30098B, no external
 * assets (no fonts, images or scripts by URL). Every value written into the page goes through `esc`.
 */

export function esc(s: string | number | null | undefined): string {
  return (s === null || s === undefined ? "" : String(s))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** `<p>` with escaped text. */
export const p = (text: string, cls?: string): string => `<p${cls ? ` class="${cls}"` : ""}>${esc(text)}</p>`;

/** A section with an escaped heading; `body` is already HTML. */
export const section = (title: string, body: string): string => `<section><h2>${esc(title)}</h2>${body}</section>`;

/** A table; headers and cells are escaped; `num` marks right-aligned column indexes. */
export function table(headers: readonly string[], rows: readonly (readonly string[])[], num: readonly number[] = []): string {
  const cls = (i: number) => (num.includes(i) ? ` class="num"` : "");
  const head = headers.map((h, i) => `<th${cls(i)}>${esc(h)}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c, i) => `<td${cls(i)}>${esc(c)}</td>`).join("")}</tr>`).join("\n");
  return `<table><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table>`;
}

export function tile(label: string, value: string): string {
  return `<div class="tile"><div class="v">${esc(value)}</div><div class="l">${esc(label)}</div></div>`;
}

export function page(x: { title: string; banners: readonly string[]; header: string; body: string; footer: string }): string {
  const banners = x.banners.map((b) => `<div class="banner">${esc(b)}</div>`).join("\n");
  return `<!doctype html>
<html lang="es-PA"><head><meta charset="utf-8"><title>${esc(x.title)}</title>
<style>
  @page { size: letter; margin: 14mm 14mm 16mm; }
  body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #0f172a; font-size: 9.5pt; line-height: 1.4; margin: 0; }
  .banner { background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; border-radius: 6px; font-weight: 700; padding: 6px 10px; margin-bottom: 8px; }
  header { border-bottom: 3px solid #2E5BFF; padding-bottom: 8px; margin-bottom: 10px; }
  .brand { font-size: 17pt; font-weight: 800; letter-spacing: -0.5px; }
  .brand .a { color: #2E5BFF; } .brand .b { color: #30098B; }
  h1 { font-size: 14pt; color: #30098B; margin: 4px 0 2px; }
  h2 { font-size: 11pt; color: #30098B; border-bottom: 1px solid #e2e8f0; padding-bottom: 2px; margin: 12px 0 4px; }
  p { margin: 2px 0; }
  .muted { color: #475569; font-size: 8.5pt; }
  .tiles { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
  .tile { flex: 1 1 22%; border: 1px solid #c7d2fe; border-radius: 8px; padding: 6px 8px; background: #eef2ff; }
  .tile .v { font-size: 13pt; font-weight: 800; color: #2E5BFF; }
  .tile .l { font-size: 8pt; color: #30098B; }
  table { width: 100%; border-collapse: collapse; margin: 4px 0; }
  th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  th { background: #eef2ff; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.03em; color: #30098B; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  section { page-break-inside: avoid; }
  footer { margin-top: 14px; border-top: 1px solid #e2e8f0; padding-top: 6px; font-size: 8.5pt; color: #475569; }
</style></head>
<body>
${banners}
<header>
  <div class="brand"><span class="a">Vijor</span> <span class="b">Networks</span></div>
  ${x.header}
</header>
${x.body}
<footer>${x.footer}</footer>
</body></html>`;
}
