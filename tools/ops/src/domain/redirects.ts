// Legacy redirects of vijornetworks.com (CONTRACT §8.4, §13.1.10): CSV → checked entries → Caddy snippet.
import { finding, type Finding } from "./findings.js";

export interface RedirectEntry {
  from: string;
  to: string;
  code: 301 | 308;
  source: string;
  note: string;
  wildcard: boolean;
}

/** Routes apps/web serves (never redirected; every `to` must be one of them). */
export const WEB_SERVED_ROUTES: readonly string[] = [
  "/",
  "/agenda",
  "/catalogo",
  "/catalogo/*",
  "/cobro-automatico/*",
  "/contacto",
  "/cookies",
  "/cotizacion/*",
  "/factura/*",
  "/firma/*",
  "/internet",
  "/internet/*",
  "/nosotros",
  "/otros-servicios",
  "/otros-servicios/*",
  "/privacidad",
  "/soporte-ti",
  "/terminos",
  "/wifi/*",
  "/robots.txt",
  "/sitemap.xml",
  "/opengraph-image",
];

/** One CSV record; double-quoted fields may contain commas and `""`. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (quoted) {
      if (c === '"' && line.charAt(i + 1) === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function norm(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** Does `path` fall on a served route pattern (exact, or `/x/*` prefix)? */
export function routeMatches(patterns: readonly string[], path: string): boolean {
  const p = norm(path);
  return patterns.some((r) => (r.endsWith("/*") ? p.startsWith(r.slice(0, -1)) && p.length > r.length - 1 : norm(r) === p));
}

export function parseRedirectCsv(text: string, servedRoutes: readonly string[]): { entries: RedirectEntry[]; findings: Finding[] } {
  const entries: RedirectEntry[] = [];
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  let header = true;
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    if (header) {
      header = false;
      if (/^from\s*,/i.test(line)) return;
    }
    const where = `line ${idx + 1}`;
    const [from = "", to = "", codeText = "", source = "", ...noteParts] = splitCsvLine(line);
    const note = noteParts.join(",");
    let ok = true;
    if (!from.startsWith("/") || from.includes("?") || /\s/.test(from)) {
      findings.push(finding("bad_from", where, `"${from}" must be a path starting with / and without a query.`));
      ok = false;
    }
    const star = from.indexOf("*");
    if (star >= 0 && !(from.endsWith("/*") && star === from.length - 1)) {
      findings.push(finding("wildcard_not_last", where, `"${from}": * is allowed only as the final /* segment.`));
      ok = false;
    }
    if (!to.startsWith("/") || /\s|\*/.test(to) || (servedRoutes.length > 0 && !routeMatches(servedRoutes, to.split("?")[0] ?? to))) {
      findings.push(finding("bad_to", where, `"${to}" must be a route served by apps/web.`));
      ok = false;
    }
    const code = Number(codeText);
    if (code !== 301 && code !== 308) {
      findings.push(finding("bad_code", where, `Code "${codeText}" must be 301 or 308.`));
      ok = false;
    }
    const wildcard = from.endsWith("/*");
    if (ok && (servedRoutes.some((r) => norm(r) === norm(from)) || (!wildcard && routeMatches(servedRoutes, from)))) {
      findings.push(finding("shadows_route", where, `"${from}" is served by apps/web and is never redirected.`));
      ok = false;
    }
    if (ok && entries.some((e) => norm(e.from) === norm(from))) {
      findings.push(finding("duplicate", where, `"${from}" is listed twice.`));
      ok = false;
    }
    if (ok) entries.push({ from, to, code: code as 301 | 308, source, note, wildcard });
  });
  for (const e of entries) {
    if (matchRedirect(entries, e.to)) findings.push(finding("chain", e.from, `"${e.to}" is itself redirected (no chains).`));
  }
  return { entries, findings };
}

/** Exact match, exact + "/", then the longest wildcard prefix. */
export function matchRedirect(entries: readonly RedirectEntry[], path: string): RedirectEntry | null {
  const exact = entries.find((e) => !e.wildcard && (e.from === path || `${e.from}/` === path || e.from === norm(path)));
  if (exact) return exact;
  const wild = entries
    .filter((e) => e.wildcard && path.startsWith(e.from.slice(0, -1)))
    .sort((a, b) => b.from.length - a.from.length);
  return wild[0] ?? null;
}

/** `(legacy_redirects) { redir … }` — exact paths (also with a trailing slash) first, wildcards last. */
export function renderCaddySnippet(entries: readonly RedirectEntry[]): string {
  const exact = entries.filter((e) => !e.wildcard).sort((a, b) => a.from.localeCompare(b.from));
  const wild = entries.filter((e) => e.wildcard).sort((a, b) => b.from.length - a.from.length || a.from.localeCompare(b.from));
  const lines = [
    "# GENERATED by `ops render-redirects` from infra/caddy/legacy-redirects.csv — edit the CSV, never this file.",
    "(legacy_redirects) {",
  ];
  for (const e of exact) {
    lines.push(`\tredir ${e.from} ${e.to} ${e.code}`);
    if (e.from !== "/" && !e.from.endsWith("/")) lines.push(`\tredir ${e.from}/ ${e.to} ${e.code}`);
  }
  for (const e of wild) lines.push(`\tredir ${e.from} ${e.to} ${e.code}`);
  lines.push("}");
  return lines.join("\n") + "\n";
}
