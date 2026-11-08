/**
 * `ops parity --base <url> [--sitemap] [--paths a,b] [--resolve host:443:ip] [--insecure]` (§18.7.3): every page
 * 200 with a title, no forbidden text, canonical on the base host, no noindex (warning).
 */
import { httpGet, type Resolve } from "../adapters/http.js";
import { PreconditionError, errorText } from "../adapters/support.js";
import { finding, type Finding } from "../domain/findings.js";
import { checkPage } from "../domain/parity.js";

export interface ParityOptions {
  base: string;
  sitemap: boolean;
  paths: readonly string[];
  resolve?: Resolve | null | undefined;
  insecure?: boolean | undefined;
}

/** `<loc>` URLs of a sitemap, rewritten onto the base origin (the sitemap may still name the production host). */
export function sitemapPaths(xml: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const loc = m[1];
    if (!loc) continue;
    try {
      const u = new URL(loc);
      out.push(`${u.pathname}${u.search}`);
    } catch {
      if (loc.startsWith("/")) out.push(loc);
    }
  }
  return [...new Set(out)];
}

export async function runParity(opts: ParityOptions): Promise<{ findings: Finding[]; pages: number }> {
  let base: URL;
  try {
    base = new URL(opts.base);
  } catch {
    throw new PreconditionError("parity: --base must be a URL");
  }
  const origin = base.origin;
  const get = (path: string) => httpGet(`${origin}${path}`, { resolve: opts.resolve, insecure: opts.insecure });
  const findings: Finding[] = [];
  let paths = [...opts.paths];
  if (opts.sitemap) {
    try {
      const sm = await get("/sitemap.xml");
      if (sm.status !== 200) findings.push(finding("sitemap_status", "/sitemap.xml", `HTTP ${sm.status}`));
      else paths = [...new Set([...paths, ...sitemapPaths(sm.body)])];
    } catch (e) {
      findings.push(finding("sitemap_error", "/sitemap.xml", errorText(e)));
    }
  }
  if (paths.length === 0) paths = ["/"];
  for (const p of paths) {
    try {
      const r = await get(p);
      findings.push(...checkPage({ url: `${origin}${p}`, status: r.status, html: r.body, canonicalHost: base.hostname }));
    } catch (e) {
      findings.push(finding("fetch_error", p, errorText(e)));
    }
  }
  return { findings, pages: paths.length };
}
