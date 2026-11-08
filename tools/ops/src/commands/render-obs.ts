/**
 * `ops render-obs --out <dir>` (critique M11; compose one-shot `obs-config`): writes into the shared volume
 *   alertmanager.yml            ← infra/grafana/prod/alertmanager.yml.tmpl with ${VARS} from the environment
 *   rules/vijor.rules.yml       ← infra/grafana/prod/rules/vijor.rules.yml with RUNBOOK_BASE_URL and the A7 matcher
 *   targets/vijor-services.json ← Prometheus file_sd of the deployed services (ABSENT_COMPONENTS omitted)
 * `ops render-alertmanager` (alias) prints only the Alertmanager config. A missing variable fails (exit 1).
 */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { CheckFailedError, PreconditionError } from "../adapters/support.js";
import { VIJOR_SERVICES, renderObsRules, renderTemplate, vijorServiceTargets } from "../domain/template.js";

export const DEFAULT_RULES = "infra/grafana/prod/rules/vijor.rules.yml";
export const DEFAULT_AM_TEMPLATE = "infra/grafana/prod/alertmanager.yml.tmpl";

export interface RenderObsInput {
  rulesText: string;
  amTemplate: string;
  vars: Readonly<Record<string, string | undefined>>;
}

export interface RenderObsOutput {
  alertmanager: string;
  rules: string;
  targets: string;
  absent: string[];
}

export function absentList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .sort();
}

export function renderAlertmanager(amTemplate: string, vars: Readonly<Record<string, string | undefined>>): string {
  const r = renderTemplate(amTemplate, vars);
  if (r.missing.length > 0) throw new CheckFailedError(`render-obs: missing variables for the Alertmanager config: ${r.missing.join(", ")}`);
  return r.text;
}

export function renderObs(input: RenderObsInput): RenderObsOutput {
  const runbookBase = input.vars.RUNBOOK_BASE_URL;
  if (!runbookBase) throw new CheckFailedError("render-obs: RUNBOOK_BASE_URL is required");
  const absent = absentList(input.vars.ABSENT_COMPONENTS);
  const unknown = absent.filter((a) => !(VIJOR_SERVICES as readonly string[]).includes(a));
  if (unknown.length > 0) throw new PreconditionError(`render-obs: ABSENT_COMPONENTS has unknown services: ${unknown.join(", ")}`);
  const alertmanager = renderAlertmanager(input.amTemplate, input.vars);
  const rules = renderObsRules(input.rulesText, { runbookBase, absent });
  if (/\{ABSENT_CONSUMER_MATCHER\}|RUNBOOK_BASE_URL/.test(rules)) throw new CheckFailedError("render-obs: placeholders left in the rendered rules");
  const targets = `${JSON.stringify(vijorServiceTargets(VIJOR_SERVICES, absent), null, 2)}\n`;
  return { alertmanager, rules, targets, absent };
}

export async function runRenderObs(opts: { out: string; rules?: string | undefined; amTemplate?: string | undefined; vars?: NodeJS.ProcessEnv | undefined }): Promise<RenderObsOutput> {
  const rendered = renderObs({
    rulesText: await readFile(opts.rules ?? DEFAULT_RULES, "utf8"),
    amTemplate: await readFile(opts.amTemplate ?? DEFAULT_AM_TEMPLATE, "utf8"),
    vars: opts.vars ?? process.env,
  });
  // Readable by the Prometheus/Alertmanager users (uid 65534) through the shared `obsconfig` volume mounted at
  // /obs-config: directories 755, files 644 (chmod also when a file already existed: writeFile's mode only applies
  // on creation). Secrets are referenced by file path, never inlined.
  for (const dir of [opts.out, join(opts.out, "rules"), join(opts.out, "targets")]) {
    await mkdir(dir, { recursive: true, mode: 0o755 });
    await chmod(dir, 0o755).catch(() => undefined); // best effort: a mount point owned by another user keeps its mode
  }
  const files: [string, string][] = [
    [join(opts.out, "alertmanager.yml"), rendered.alertmanager],
    [join(opts.out, "rules", "vijor.rules.yml"), rendered.rules],
    [join(opts.out, "targets", "vijor-services.json"), rendered.targets],
  ];
  for (const [path, text] of files) {
    await writeFile(path, text, { mode: 0o644 });
    await chmod(path, 0o644);
  }
  return rendered;
}
