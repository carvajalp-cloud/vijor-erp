/**
 * `ops env-fill <example> [--keep a,b]` — prints the env template with a dummy value for every empty key, for
 * `docker compose config` checks only (never a real env file). Secret-like keys get `CHANGE_ME` (allowed by the
 * secret scanner), other empty keys `dummy`; `--keep` leaves keys empty on purpose (e.g. OTEL_ENDPOINT).
 */
import { readFile } from "node:fs/promises";

import { parseEnvLines, SECRET_VARS } from "../domain/env-template.js";

const SECRETISH = /PASS|SECRET|TOKEN|KEY|_SAS_|CONNECTION_STRING|CREDENTIAL/;

export function fillEnv(text: string, keep: readonly string[] = []): { text: string; filled: string[] } {
  const filled: string[] = [];
  // Which line is an empty assignment is decided by the domain parser (quotes, `export `, trailing comments);
  // a value that is only a comment (`KEY=# why`) also counts as empty. Lines are rewritten in place.
  const emptyLines = new Set(parseEnvLines(text).filter((e) => e.value === "" || e.value.startsWith("#")).map((e) => e.line));
  const lines = text.split(/\r?\n/).map((line, idx) => {
    const m = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m || !emptyLines.has(idx + 1)) return line;
    const [, lead = "", key = "", rest = ""] = m;
    const value = rest.trim();
    if (keep.includes(key)) return line;
    filled.push(key);
    const dummy = SECRET_VARS.has(key) || SECRETISH.test(key) ? "CHANGE_ME" : "dummy";
    const comment = value.startsWith("#") ? ` ${value}` : "";
    return `${lead}${key}=${dummy}${comment}`;
  });
  return { text: lines.join("\n"), filled };
}

export async function runEnvFill(example: string, keep: readonly string[]): Promise<{ text: string; filled: string[] }> {
  return fillEnv(await readFile(example, "utf8"), keep);
}
