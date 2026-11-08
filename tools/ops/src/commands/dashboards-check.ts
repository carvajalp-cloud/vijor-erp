/** `ops dashboards-check <dir>` (§13.1.9): every panel uses a known metric and a provisioned datasource uid. */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { KNOWN_METRICS, checkDashboard } from "../domain/dashboards.js";
import { finding, type Finding } from "../domain/findings.js";

export const DATASOURCE_UIDS: ReadonlySet<string> = new Set(["prometheus", "loki", "tempo"]);

export async function runDashboardsCheck(dir: string): Promise<{ findings: Finding[]; files: number }> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  const findings: Finding[] = [];
  for (const f of files) {
    let json: unknown;
    try {
      json = JSON.parse(await readFile(join(dir, f), "utf8"));
    } catch {
      findings.push(finding("invalid_json", f, "not valid JSON"));
      continue;
    }
    findings.push(...checkDashboard(json, KNOWN_METRICS, DATASOURCE_UIDS).map((x) => ({ ...x, path: `${f}:${x.path}` })));
  }
  if (files.length === 0) findings.push(finding("no_dashboards", dir, "no *.json dashboard found"));
  return { findings, files: files.length };
}
