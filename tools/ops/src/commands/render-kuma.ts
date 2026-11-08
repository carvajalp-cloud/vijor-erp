/**
 * `ops render-kuma --apex <apex> [--skip a,b] [--in infra/uptime-kuma/monitors.json]` → importable Uptime Kuma
 * backup JSON on stdout (CONTRACT §10.4): `{APEX}` replaced; internal monitors of absent components dropped
 * (critique M11).
 */
import { readFile } from "node:fs/promises";

import { PreconditionError } from "../adapters/support.js";

export const DEFAULT_KUMA = "infra/uptime-kuma/monitors.json";

function monitorTargets(m: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of ["url", "hostname"]) {
    const v = m[k];
    if (typeof v !== "string" || v === "") continue;
    try {
      out.push(new URL(v).hostname);
    } catch {
      out.push(v);
    }
  }
  return out;
}

export function renderKuma(text: string, apex: string, skip: readonly string[]): { json: string; dropped: string[]; monitors: number } {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(apex)) throw new PreconditionError("render-kuma: --apex must be a hostname (e.g. vijornetworks.com)");
  const replaced = text.split("{APEX}").join(apex);
  const doc: unknown = JSON.parse(replaced);
  if (typeof doc !== "object" || doc === null) throw new PreconditionError("render-kuma: monitors file is not a JSON object");
  const record = doc as Record<string, unknown>;
  const list = record.monitorList;
  if (!Array.isArray(list)) throw new PreconditionError("render-kuma: monitors file has no monitorList");
  const dropped: string[] = [];
  const kept = list.filter((m: unknown) => {
    if (typeof m !== "object" || m === null) return true;
    const mon = m as Record<string, unknown>;
    const hit = monitorTargets(mon).some((h) => skip.includes(h));
    if (hit) dropped.push(typeof mon.name === "string" ? mon.name : "?");
    return !hit;
  });
  const out = { ...record, monitorList: kept };
  if (/\{APEX\}/.test(JSON.stringify(out))) throw new PreconditionError("render-kuma: {APEX} left in the output");
  return { json: `${JSON.stringify(out, null, 2)}\n`, dropped, monitors: kept.length };
}

export async function runRenderKuma(opts: { apex: string; skip: readonly string[]; input?: string | undefined }): Promise<ReturnType<typeof renderKuma>> {
  return renderKuma(await readFile(opts.input ?? DEFAULT_KUMA, "utf8"), opts.apex, opts.skip);
}
