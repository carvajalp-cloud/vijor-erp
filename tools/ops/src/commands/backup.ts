/**
 * `ops backup` (CONTRACT §2 F3): every database (snapshot dump + row counts), roles, every Garage bucket, the
 * Keycloak realm — each age-encrypted to a scratch file, uploaded, removed — then manifest.json and DONE (last).
 * Any failure leaves the set without DONE; scratch `<OPS_WORK_DIR>/<setId>` is always removed.
 */
import { mkdir, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

import { ageVersion, encryptToFile } from "../adapters/age.js";
import { copyBucketToDir, rcloneVersion, tarDir } from "../adapters/garage.js";
import { partialExport } from "../adapters/keycloak.js";
import { dumpGlobals, dumpWithCounts, pgDumpVersion } from "../adapters/postgres.js";
import { PreconditionError, ensureDir, formatBytes, freeBytes, sha256Text, walkFiles } from "../adapters/support.js";
import { manifestSchema, type Manifest, type ManifestItem } from "../domain/manifest.js";
import { setIdOf } from "../domain/schedule.js";
import { requireRecipients } from "../env.js";

import { itemKey, selected, type ItemKind, type OpsContext, type Selector } from "./context.js";
import { listSets } from "./sets.js";

export interface BackupOptions {
  only?: Selector[] | null | undefined;
}

export interface BackupResult {
  setId: string;
  key: string; // "<env>/<setId>/"
  partial: boolean;
  items: number;
  bytes: number;
  durationMs: number;
  /** finishedAt per kind (metric vijor_backup_last_success_timestamp_seconds{kind}) */
  kinds: ItemKind[];
}

/** Free-space precondition (critique m6): free(OPS_WORK_DIR) ≥ factor × bytes of the last complete set. */
export async function checkFreeSpace(ctx: OpsContext, op: string): Promise<void> {
  const sets = await listSets(ctx.target, ctx.env.BACKUP_ENV);
  const last = [...sets].reverse().find((s) => s.full);
  if (!last) return;
  const free = await freeBytes(ctx.env.OPS_WORK_DIR);
  const need = ctx.env.BACKUP_MIN_FREE_FACTOR * last.bytes;
  if (free < need) {
    throw new PreconditionError(
      `${op}: not enough free space in OPS_WORK_DIR (${formatBytes(free)} free, need ${formatBytes(need)} = ${ctx.env.BACKUP_MIN_FREE_FACTOR} × last set)`,
    );
  }
}

export async function runBackup(ctx: OpsContext, opts: BackupOptions = {}): Promise<BackupResult> {
  const env = ctx.env;
  const missing = requireRecipients(env);
  if (missing) throw new PreconditionError(missing);
  await checkFreeSpace(ctx, "backup");

  const startedAt = ctx.now();
  const t0 = Date.now();
  const setId = setIdOf(startedAt);
  const prefix = `${env.BACKUP_ENV}/${setId}/`;
  const work = join(env.OPS_WORK_DIR, setId);
  const only = opts.only ?? null;
  const partial = only !== null && only.length > 0;
  await rm(work, { recursive: true, force: true });
  await ensureDir(work);
  const items: ManifestItem[] = [];
  let bytes = 0;

  const store = async (kind: ItemKind, name: string, make: (file: string) => Promise<Omit<ManifestItem, "kind" | "name" | "key" | "cipherBytes"> & { cipherBytes: number }>): Promise<void> => {
    const key = itemKey(kind, name);
    const file = join(work, key.replace(/\//g, "__"));
    const t = Date.now();
    const meta = await make(file);
    const put = await ctx.target.put(prefix + key, file);
    await unlink(file).catch(() => undefined);
    if (put.bytes !== meta.cipherBytes) throw new Error(`${key}: uploaded ${put.bytes} bytes, expected ${meta.cipherBytes}`);
    items.push({ kind, name, key, ...meta });
    bytes += put.bytes;
    ctx.log(`backup ${prefix}${key} ${formatBytes(put.bytes)} in ${Date.now() - t} ms`);
  };

  try {
    for (const db of env.PG_DATABASES) {
      if (!selected(only, "pg", db)) continue;
      await store("pg", db, async (file) => {
        const { rowCounts, result } = await dumpWithCounts(env, db, (dump) => encryptToFile(dump, env.BACKUP_AGE_RECIPIENTS, file));
        return { plainSha256: result.plain.sha256, plainBytes: result.plain.bytes, cipherSha256: result.cipher.sha256, cipherBytes: result.cipher.bytes, rowCounts };
      });
    }
    if (selected(only, "pg_globals", "globals")) {
      await store("pg_globals", "globals", async (file) => {
        const g = dumpGlobals(env);
        const [r] = await Promise.all([encryptToFile(g.stream, env.BACKUP_AGE_RECIPIENTS, file), g.done]);
        return { plainSha256: r.plain.sha256, plainBytes: r.plain.bytes, cipherSha256: r.cipher.sha256, cipherBytes: r.cipher.bytes };
      });
    }
    for (const bucket of env.S3_BUCKETS) {
      if (!selected(only, "garage", bucket)) continue;
      await store("garage", bucket, async (file) => {
        const dir = join(work, "garage", bucket);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await copyBucketToDir(env, bucket, dir);
        const objects = await walkFiles(dir);
        const t = tarDir(dir);
        const [r] = await Promise.all([encryptToFile(t.stream, env.BACKUP_AGE_RECIPIENTS, file), t.done]);
        await rm(dir, { recursive: true, force: true });
        return { plainSha256: r.plain.sha256, plainBytes: r.plain.bytes, cipherSha256: r.cipher.sha256, cipherBytes: r.cipher.bytes, objects };
      });
    }
    if (selected(only, "keycloak_realm", env.KEYCLOAK_REALM)) {
      await store("keycloak_realm", env.KEYCLOAK_REALM, async (file) => {
        const json = await partialExport({ ...env });
        const r = await encryptToFile(Readable.from([json]), env.BACKUP_AGE_RECIPIENTS, file);
        return { plainSha256: r.plain.sha256, plainBytes: r.plain.bytes, cipherSha256: r.cipher.sha256, cipherBytes: r.cipher.bytes };
      });
    }
    if (items.length === 0) throw new PreconditionError("backup: --only selected nothing");

    const manifest: Manifest = manifestSchema.parse({
      version: 1,
      setId,
      env: env.BACKUP_ENV,
      startedAt: startedAt.toISOString(),
      finishedAt: ctx.now().toISOString(),
      tool: { gitSha: env.GIT_SHA, pgDump: await pgDumpVersion(), age: await ageVersion(), rclone: await rcloneVersion() },
      recipients: env.BACKUP_AGE_RECIPIENTS,
      items,
    });
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    await ctx.target.put(`${prefix}manifest.json`, Readable.from([Buffer.from(text)]));
    await ctx.target.put(`${prefix}DONE`, Readable.from([Buffer.from(`${sha256Text(text)}\n`)]));
    ctx.log(`backup ${prefix} complete: ${items.length} items, ${formatBytes(bytes)}${partial ? " (partial)" : ""}`);
    return { setId, key: prefix, partial, items: items.length, bytes, durationMs: Date.now() - t0, kinds: [...new Set(items.map((i) => i.kind))] };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
