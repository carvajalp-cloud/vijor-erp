/**
 * `ops compose-check <config.json|-> --env staging|prod --topology T1|T2` — rules R1–R18 (§7.5) on the output of
 * `docker compose … config --format json`.
 */
import { PreconditionError } from "../adapters/support.js";
import { checkCompose } from "../domain/compose-policy.js";
import type { Finding } from "../domain/findings.js";

import { readInput } from "./output.js";

export function parseEnvName(v: string | undefined): "staging" | "prod" {
  if (v === "staging" || v === "prod") return v;
  if (v === "production") return "prod";
  throw new PreconditionError("--env must be staging or prod");
}

export function parseTopology(v: string | undefined): "T1" | "T2" {
  const t = (v ?? "").toUpperCase();
  if (t === "T1" || t === "T2") return t;
  throw new PreconditionError("--topology must be T1 or T2");
}

export async function runComposeCheck(input: string, env: "staging" | "prod", topology: "T1" | "T2"): Promise<Finding[]> {
  let config: unknown;
  try {
    config = JSON.parse(await readInput(input));
  } catch {
    throw new PreconditionError("compose-check: input is not JSON (use docker compose … config --format json)");
  }
  return checkCompose(config, { env, topology });
}
