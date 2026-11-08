// Backup set manifest and restore-drill verification (CONTRACT §9.4, §13.1.3).
import { z } from "zod";

import { finding, type Finding } from "./findings.js";

export type { Finding } from "./findings.js";

export const manifestSchema = z.object({
  version: z.literal(1),
  setId: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{4}Z$/),
  env: z.enum(["dev", "rehearsal", "staging", "prod"]),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  tool: z.object({ gitSha: z.string(), pgDump: z.string(), age: z.string(), rclone: z.string() }),
  recipients: z.array(z.string().regex(/^age1[0-9a-z]{58}$/)).min(1),
  items: z
    .array(
      z.object({
        kind: z.enum(["pg", "pg_globals", "garage", "keycloak_realm"]),
        name: z.string(), // db, bucket or "vijor"
        key: z.string(), // object key relative to the set
        plainSha256: z.string().regex(/^[0-9a-f]{64}$/),
        plainBytes: z.number().int().nonnegative(),
        cipherSha256: z.string().regex(/^[0-9a-f]{64}$/),
        cipherBytes: z.number().int().nonnegative(),
        rowCounts: z.record(z.number().int().nonnegative()).optional(), // pg: table → rows
        objects: z.array(z.object({ key: z.string(), bytes: z.number().int() })).optional(), // garage
      }),
    )
    .min(1),
});
export type Manifest = z.infer<typeof manifestSchema>;
export type ManifestItem = Manifest["items"][number];

export interface CountComparison {
  ok: boolean;
  mismatches: { table: string; expected: number; restored: number | null }[];
  unexpected: string[];
}
export interface ObjectComparison {
  ok: boolean;
  missing: string[];
  extra: string[];
  sizeMismatch: string[];
}
/** Outcome of restoring one manifest item in a drill (filled by the drill command). */
export interface DrillItemResult {
  key: string;
  ok: boolean;
  findings?: readonly Finding[] | undefined;
  counts?: CountComparison | undefined;
  objects?: ObjectComparison | undefined;
  durationMs?: number | undefined;
  note?: string | undefined;
}

export function verifyItem(
  item: ManifestItem,
  observed: { cipherSha256: string; cipherBytes: number; plainSha256?: string | undefined; plainBytes?: number | undefined },
): Finding[] {
  const out: Finding[] = [];
  if (observed.cipherSha256 !== item.cipherSha256) out.push(finding("cipher_sha_mismatch", item.key, "The encrypted file does not match the manifest checksum."));
  if (observed.cipherBytes !== item.cipherBytes) out.push(finding("cipher_bytes_mismatch", item.key, `Encrypted size ${observed.cipherBytes} ≠ manifest ${item.cipherBytes}.`));
  if (observed.plainSha256 !== undefined && observed.plainSha256 !== item.plainSha256) out.push(finding("plain_sha_mismatch", item.key, "The decrypted content does not match the manifest checksum."));
  if (observed.plainBytes !== undefined && observed.plainBytes !== item.plainBytes) out.push(finding("plain_bytes_mismatch", item.key, `Decrypted size ${observed.plainBytes} ≠ manifest ${item.plainBytes}.`));
  return out;
}

export function compareCounts(expected: Readonly<Record<string, number>>, restored: Readonly<Record<string, number>>): CountComparison {
  const mismatches: CountComparison["mismatches"] = [];
  for (const table of Object.keys(expected).sort()) {
    const want = expected[table] ?? 0;
    const got = Object.prototype.hasOwnProperty.call(restored, table) ? (restored[table] ?? null) : null;
    if (got !== want) mismatches.push({ table, expected: want, restored: got });
  }
  const unexpected = Object.keys(restored)
    .filter((t) => !Object.prototype.hasOwnProperty.call(expected, t))
    .sort();
  return { ok: mismatches.length === 0, mismatches, unexpected };
}

export function compareObjects(expected: readonly { key: string; bytes: number }[], restored: readonly { key: string; bytes: number }[]): ObjectComparison {
  const want = new Map(expected.map((o) => [o.key, o.bytes]));
  const got = new Map(restored.map((o) => [o.key, o.bytes]));
  const missing = [...want.keys()].filter((k) => !got.has(k)).sort();
  const extra = [...got.keys()].filter((k) => !want.has(k)).sort();
  const sizeMismatch = [...want.entries()]
    .filter(([k, b]) => got.has(k) && got.get(k) !== b)
    .map(([k]) => k)
    .sort();
  return { ok: missing.length === 0 && extra.length === 0 && sizeMismatch.length === 0, missing, extra, sizeMismatch };
}

function hasKey(keys: readonly string[], name: string): boolean {
  return keys.some((k) => k === name || k.endsWith(`/${name}`));
}

/** A set is complete when DONE is present and its content equals sha256(manifest.json). */
export function isCompleteSet(keys: readonly string[], manifestSha256: string | null, doneContent: string | null): boolean {
  if (!hasKey(keys, "DONE") || !hasKey(keys, "manifest.json")) return false;
  if (manifestSha256 === null || doneContent === null) return false;
  return doneContent.trim().toLowerCase() === manifestSha256.trim().toLowerCase();
}

const KIND_LABEL: Record<ManifestItem["kind"], string> = {
  pg: "Base de datos",
  pg_globals: "Roles de Postgres",
  garage: "Archivos (bucket)",
  keycloak_realm: "Realm de Keycloak",
};

function detail(r: DrillItemResult | undefined): string {
  if (!r) return "sin resultado";
  const parts: string[] = [];
  if (r.counts) parts.push(r.counts.ok ? "conteos iguales" : `${r.counts.mismatches.length} tabla(s) con conteo distinto`);
  if (r.objects) parts.push(r.objects.ok ? "objetos iguales" : `faltan ${r.objects.missing.length}, sobran ${r.objects.extra.length}, tamaño distinto ${r.objects.sizeMismatch.length}`);
  for (const f of r.findings ?? []) parts.push(f.code);
  if (r.note) parts.push(r.note);
  return parts.join("; ").replace(/\|/g, "/") || "—";
}

function itemOk(r: DrillItemResult | undefined): boolean {
  if (!r?.ok) return false;
  if (r.counts && !r.counts.ok) return false;
  if (r.objects && !r.objects.ok) return false;
  return !(r.findings ?? []).some((f) => f.severity === "error");
}

/** Drill report (Spanish, for the owner) + JSON twin. Every manifest item gets one row. */
export function summarizeDrill(m: Manifest, results: DrillItemResult[], startedAt: Date, finishedAt: Date): { ok: boolean; markdown: string; json: object } {
  const byKey = new Map(results.map((r) => [r.key, r]));
  const rows = m.items.map((item) => {
    const r = byKey.get(item.key);
    return { item, result: r, ok: itemOk(r) };
  });
  const ok = rows.length > 0 && rows.every((r) => r.ok);
  const seconds = Math.max(0, Math.round((finishedAt.getTime() - startedAt.getTime()) / 1000));
  const lines = [
    `# Simulacro de restauración ${m.setId}`,
    "",
    `- Entorno: ${m.env}`,
    `- Inicio: ${startedAt.toISOString()}`,
    `- Fin: ${finishedAt.toISOString()} (${seconds} s)`,
    `- Elementos: ${rows.length}`,
    "",
    "| Elemento | Tipo | Resultado | Detalle |",
    "|---|---|---|---|",
    ...rows.map((r) => `| ${r.item.key} | ${KIND_LABEL[r.item.kind]} | ${r.ok ? "OK" : "FALLÓ"} | ${detail(r.result)} |`),
    "",
    `Resultado: ${ok ? "OK" : "FALLÓ"}`,
  ];
  const json = {
    setId: m.setId,
    env: m.env,
    ok,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationSeconds: seconds,
    items: rows.map((r) => ({
      key: r.item.key,
      kind: r.item.kind,
      name: r.item.name,
      ok: r.ok,
      counts: r.result?.counts ?? null,
      objects: r.result?.objects ?? null,
      findings: r.result?.findings ?? [],
      note: r.result?.note ?? null,
    })),
  };
  return { ok, markdown: lines.join("\n") + "\n", json };
}
