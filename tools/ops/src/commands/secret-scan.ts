/**
 * `ops secret-scan [--files-from -|<list file>] [--allow <file>] [paths…]` (§13.1.7): scans tracked files (`git
 * ls-files`, run from the repository root) or the given list (stdin, list file or positionals); skips pnpm-lock.yaml, docs/reports/*.json|html and binary files.
 */
import { readFile } from "node:fs/promises";

import { runOk } from "../adapters/exec.js";
import type { Finding } from "../domain/findings.js";
import { parseAllowList, scanText, type AllowRule } from "../domain/secret-scan.js";

export const DEFAULT_ALLOW = "tools/ops/secret-scan.allow";

export function skipPath(path: string): boolean {
  return path === "pnpm-lock.yaml" || path.endsWith("/pnpm-lock.yaml") || /^docs\/reports\/.*\.(json|html)$/.test(path);
}

export function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8192).includes(0);
}

/** Paths of a `--files-from` list: one per line or NUL-separated; blank lines and surrounding spaces ignored. */
export function fileList(text: string): string[] {
  return text
    .split(/\r?\n|\0/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function trackedFiles(): Promise<string[]> {
  const out = await runOk("git", ["ls-files", "-z"], { cwd: process.cwd() });
  return out.split("\0").filter(Boolean);
}

export async function loadAllow(path: string | undefined): Promise<AllowRule[]> {
  try {
    return parseAllowList(await readFile(path ?? DEFAULT_ALLOW, "utf8"));
  } catch (e) {
    if (path) throw e;
    return [];
  }
}

export async function runSecretScan(files: readonly string[], allow: readonly AllowRule[]): Promise<{ findings: Finding[]; scanned: number }> {
  const findings: Finding[] = [];
  let scanned = 0;
  for (const f of files) {
    const path = f.replace(/\\/g, "/").replace(/^\.\//, "");
    if (skipPath(path)) continue;
    let buf: Buffer;
    try {
      buf = await readFile(f);
    } catch {
      continue; // deleted in the work tree
    }
    if (isBinary(buf)) continue;
    scanned++;
    findings.push(...scanText(path, buf.toString("utf8"), allow));
  }
  return { findings, scanned };
}
