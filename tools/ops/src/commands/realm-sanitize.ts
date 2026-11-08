/**
 * `ops realm-sanitize <in> <out>` (D27, §11.1): partial export of the dev realm → production realm file:
 * sanitizeRealm (users, keys, ids dropped; fixed flow ids; secrets and URLs → placeholders) + production overrides;
 * `findSecrets` must be empty. Exit 1 on any error finding (the file is still written: placeholders only), and the
 * file is never written when a secret value would remain.
 */
import { readFile, writeFile } from "node:fs/promises";

import { CheckFailedError } from "../adapters/support.js";
import { finding, type Finding } from "../domain/findings.js";
import { DEFAULT_SECRET_PLACEHOLDERS, DEFAULT_URL_MAP, applyProductionOverrides, findSecrets, sanitizeRealm } from "../domain/realm.js";

export function sanitizeForProduction(exported: unknown): { text: string; findings: Finding[]; secrets: string[] } {
  const { realm, findings } = sanitizeRealm(exported, { secretPlaceholders: DEFAULT_SECRET_PLACEHOLDERS, urlMap: DEFAULT_URL_MAP });
  const prod = applyProductionOverrides(realm);
  const secrets = findSecrets(prod);
  const all = [...findings, ...secrets.map((p) => finding("secret_left", p, "secret value left after sanitizing"))];
  return { text: `${JSON.stringify(prod, null, 2)}\n`, findings: all, secrets };
}

export async function runRealmSanitize(input: string, output: string): Promise<Finding[]> {
  const exported: unknown = JSON.parse(await readFile(input, "utf8"));
  const r = sanitizeForProduction(exported);
  if (r.secrets.length > 0) throw new CheckFailedError(`realm-sanitize: secret values left at ${r.secrets.join(", ")} — file not written`);
  await writeFile(output, r.text, { mode: 0o644 });
  return r.findings;
}
