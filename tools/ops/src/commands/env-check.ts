/**
 * `ops env-check <compose.yml…> --template <.env.x.example> [--env prod]` (§13.1.8): every variable referenced by
 * the compose files is in the template (required ones), no secret has a value, public values are filled; with
 * `--env prod` also the services' boot refusals (`checkProdBootPolicy`, critique B4) on the template values.
 */
import { readFile } from "node:fs/promises";

import { checkEnvTemplate, checkProdBootPolicy, parseEnvLines, SECRET_VARS, varsReferenced, type ServiceEnv, type VarRef } from "../domain/env-template.js";
import type { Finding } from "../domain/findings.js";

/** Union of the references of several files; `required` wins, `hasDefault` only when every file has one. */
export function mergeRefs(lists: readonly (readonly VarRef[])[]): VarRef[] {
  const map = new Map<string, VarRef>();
  for (const list of lists) {
    for (const r of list) {
      const prev = map.get(r.name);
      map.set(r.name, prev ? { name: r.name, required: prev.required || r.required, hasDefault: prev.hasDefault && r.hasDefault } : { ...r });
    }
  }
  return [...map.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** The policy's components all read the same flat template (one `.env.<env>` feeds every service). */
export function templateServiceEnv(templateText: string): ServiceEnv {
  const flat: Record<string, string> = {};
  for (const l of parseEnvLines(templateText)) flat[l.key] = l.value;
  const out: Record<string, Record<string, string>> = {};
  for (const svc of ["notificaciones", "ventas", "facturacion", "integraciones", "catalogo", "clientes", "mesa", "contabilidad", "mercadeo", "reportes"]) out[svc] = flat;
  return out;
}

export function envCheck(composeTexts: readonly string[], templateText: string, env: "staging" | "prod" | null): Finding[] {
  const refs = mergeRefs(composeTexts.map((t) => varsReferenced(t)));
  const findings = checkEnvTemplate(refs, templateText, SECRET_VARS);
  if (env) findings.push(...checkProdBootPolicy(templateServiceEnv(templateText), env));
  return findings;
}

export async function runEnvCheck(composeFiles: readonly string[], template: string, env: "staging" | "prod" | null): Promise<Finding[]> {
  const texts = await Promise.all(composeFiles.map((f) => readFile(f, "utf8")));
  return envCheck(texts, await readFile(template, "utf8"), env);
}
