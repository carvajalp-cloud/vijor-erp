/**
 * `ops render-redirects [--check] [--csv <file>] [--out <file>]` (D14): legacy-redirects.csv → Caddy snippet
 * `(legacy_redirects)`. `--check` exits 1 when the committed snippet differs from the render (gate).
 */
import { readFile, writeFile } from "node:fs/promises";

import type { Finding } from "../domain/findings.js";
import { WEB_SERVED_ROUTES, parseRedirectCsv, renderCaddySnippet } from "../domain/redirects.js";

export const DEFAULT_CSV = "infra/caddy/legacy-redirects.csv";
export const DEFAULT_SNIPPET = "infra/caddy/prod/snippets/legacy-redirects.caddy";

export interface RenderRedirectsResult {
  findings: Finding[];
  snippet: string;
  entries: number;
  upToDate: boolean | null; // --check only
  written: boolean;
}

export async function runRenderRedirects(opts: { check: boolean; csv?: string | undefined; out?: string | undefined }): Promise<RenderRedirectsResult> {
  const csv = await readFile(opts.csv ?? DEFAULT_CSV, "utf8");
  const parsed = parseRedirectCsv(csv, WEB_SERVED_ROUTES);
  const snippet = renderCaddySnippet(parsed.entries);
  const out = opts.out ?? DEFAULT_SNIPPET;
  const errors = parsed.findings.some((f) => f.severity === "error");
  if (opts.check) {
    let current: string | null = null;
    try {
      current = await readFile(out, "utf8");
    } catch {
      current = null;
    }
    return { findings: parsed.findings, snippet, entries: parsed.entries.length, upToDate: current === snippet, written: false };
  }
  if (!errors) await writeFile(out, snippet, { mode: 0o644 });
  return { findings: parsed.findings, snippet, entries: parsed.entries.length, upToDate: null, written: !errors };
}
