/**
 * `ops caddy-diff <current> <cutover>` (§13.1.13): the T2 cutover host Caddyfile may change only the
 * `vijornetworks.com` block and add `*.vijornetworks.com` blocks; everything else byte-for-byte.
 */
import { readFile } from "node:fs/promises";

import { compareHostCaddyfiles } from "../domain/caddy-diff.js";
import type { Finding } from "../domain/findings.js";

export const REPLACEABLE = ["vijornetworks.com"] as const;

export async function runCaddyDiff(current: string, cutover: string): Promise<Finding[]> {
  const [a, b] = await Promise.all([readFile(current, "utf8"), readFile(cutover, "utf8")]);
  return compareHostCaddyfiles(a, b, { replaceable: REPLACEABLE });
}
