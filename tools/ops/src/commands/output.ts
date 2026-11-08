/** Printing findings and reading inputs for the check commands. */
import { readFile } from "node:fs/promises";

import type { Finding } from "../domain/findings.js";

export function formatFinding(f: Finding): string {
  return `${f.severity === "error" ? "ERROR" : "warn "} ${f.code} ${f.path}: ${f.message}`;
}

/** Prints every finding and a summary line; returns the number of errors. */
export function printFindings(label: string, findings: readonly Finding[], write: (s: string) => void = (s) => process.stdout.write(s)): number {
  for (const f of findings) write(`${formatFinding(f)}\n`);
  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.length - errors;
  write(`${label}: ${errors} error(s), ${warnings} warning(s)\n`);
  return errors;
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** File path or `-` for stdin. */
export async function readInput(path: string): Promise<string> {
  return path === "-" ? readStdin() : readFile(path, "utf8");
}
