/**
 * `ops redirects-check --base <url> [--csv <file>] [--resolve host:443:ip] [--insecure]` (§18.7.4): each `from`
 * answers its code with `Location` = `to`, each `to` answers 200, an unknown path answers 404.
 */
import { readFile } from "node:fs/promises";

import { httpGet, type Resolve } from "../adapters/http.js";
import { PreconditionError, errorText } from "../adapters/support.js";
import { finding, type Finding } from "../domain/findings.js";
import { WEB_SERVED_ROUTES, parseRedirectCsv } from "../domain/redirects.js";

import { DEFAULT_CSV } from "./render-redirects.js";

export function locationPath(location: string | undefined, origin: string): string | null {
  if (!location) return null;
  try {
    const u = new URL(location, origin);
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

export async function runRedirectsCheck(opts: { base: string; csv?: string | undefined; resolve?: Resolve | null | undefined; insecure?: boolean | undefined }): Promise<{ findings: Finding[]; checked: number }> {
  let origin: string;
  try {
    origin = new URL(opts.base).origin;
  } catch {
    throw new PreconditionError("redirects-check: --base must be a URL");
  }
  const parsed = parseRedirectCsv(await readFile(opts.csv ?? DEFAULT_CSV, "utf8"), WEB_SERVED_ROUTES);
  const findings: Finding[] = [...parsed.findings];
  const get = (path: string) => httpGet(`${origin}${path}`, { resolve: opts.resolve, insecure: opts.insecure });
  const targets = new Set<string>();
  for (const e of parsed.entries) {
    const from = e.wildcard ? `${e.from.replace(/\*$/, "")}comprobacion-vijor` : e.from;
    try {
      const r = await get(from);
      if (r.status !== e.code) findings.push(finding("redirect_status", from, `expected ${e.code}, got ${r.status}`));
      const loc = locationPath(typeof r.headers.location === "string" ? r.headers.location : undefined, origin);
      if (loc !== e.to) findings.push(finding("redirect_location", from, `expected Location ${e.to}, got ${loc ?? "(none)"}`));
      targets.add(e.to);
    } catch (err) {
      findings.push(finding("fetch_error", from, errorText(err)));
    }
  }
  for (const to of targets) {
    try {
      const r = await get(to);
      if (r.status !== 200) findings.push(finding("target_status", to, `expected 200, got ${r.status}`));
    } catch (err) {
      findings.push(finding("fetch_error", to, errorText(err)));
    }
  }
  try {
    const probe = "/__vijor-ruta-inexistente";
    const r = await get(probe);
    if (r.status !== 404) findings.push(finding("unknown_not_404", probe, `expected 404, got ${r.status}`));
  } catch (err) {
    findings.push(finding("fetch_error", "/__vijor-ruta-inexistente", errorText(err)));
  }
  return { findings, checked: parsed.entries.length };
}
