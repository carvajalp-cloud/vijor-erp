/**
 * `ops drill` / `ops restore --mode drill` (CONTRACT §2 F4): newest complete set → download → ciphertext sha256 →
 * decrypt → plaintext sha256 → pg_restore into `drill_<db>_<yyyymmddhhmm>` → row counts vs manifest → Garage tars
 * extracted, objects vs manifest → realm JSON clients → drop every drill database and the scratch directory
 * (`finally`) → `drill/<stamp>.json|.md` next to the set.
 */
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

import { decryptToFile } from "../adapters/age.js";
import { untarFile } from "../adapters/garage.js";
import { REQUIRED_REALM_CLIENTS, clientIdsOf } from "../adapters/keycloak.js";
import { countDatabase, createDatabase, databaseOwner, dropDatabase, listDatabases, restoreDump } from "../adapters/postgres.js";
import { CheckFailedError, PreconditionError, ensureDir, errorText, fileSha256, formatBytes, freeBytes, stampOf, walkFiles } from "../adapters/support.js";
import type { BackupTarget } from "../adapters/target.js";
import type { Finding } from "../domain/findings.js";
import { compareCounts, compareObjects, summarizeDrill, verifyItem, type DrillItemResult, type Manifest, type ManifestItem } from "../domain/manifest.js";

import { selected, type OpsContext, type Selector } from "./context.js";
import { chooseSet, listSets, type SetInfo } from "./sets.js";

export interface DrillOptions {
  set?: string | undefined;
  only?: Selector[] | null | undefined;
  reportDir?: string | undefined;
}

export interface DrillOutcome {
  ok: boolean;
  setId: string;
  stamp: string;
  markdown: string;
  json: object;
  durationMs: number;
}

/** Downloads one item, checks the ciphertext, decrypts it and checks the plaintext. */
export async function fetchAndDecrypt(
  target: BackupTarget,
  set: SetInfo,
  item: ManifestItem,
  scratch: string,
  identityFile: string,
): Promise<{ plainFile: string; findings: Finding[] }> {
  const base = join(scratch, item.key.replace(/\//g, "__"));
  const cipherFile = `${base}.age`;
  const plainFile = `${base}.plain`;
  await target.get(set.prefix + item.key, cipherFile);
  const cipher = await fileSha256(cipherFile);
  let findings = verifyItem(item, { cipherSha256: cipher.sha256, cipherBytes: cipher.bytes });
  if (findings.some((f) => f.severity === "error")) return { plainFile, findings };
  const plain = await decryptToFile(cipherFile, identityFile, plainFile);
  await rm(cipherFile, { force: true });
  findings = verifyItem(item, { cipherSha256: cipher.sha256, cipherBytes: cipher.bytes, plainSha256: plain.sha256, plainBytes: plain.bytes });
  return { plainFile, findings };
}

export function ownerFallback(db: string): string {
  return db.startsWith("vijor_") ? db.slice("vijor_".length) : db;
}

export async function requireIdentity(file: string): Promise<void> {
  try {
    await access(file);
  } catch {
    throw new PreconditionError(`BACKUP_AGE_IDENTITY_FILE not readable (${file}); restores and drills need the private key`);
  }
}

export async function runDrill(ctx: OpsContext, opts: DrillOptions = {}): Promise<DrillOutcome> {
  const env = ctx.env;
  await requireIdentity(env.BACKUP_AGE_IDENTITY_FILE);
  const sets = await listSets(ctx.target, env.BACKUP_ENV);
  const only = opts.only ?? null;
  let set = chooseSet(sets, opts.set, null);
  if (only && only.length > 0 && (!opts.set || opts.set === "latest")) {
    set = [...sets].reverse().find((s) => s.done && s.manifest?.items.some((i) => selected(only, i.kind, i.name))) ?? null;
  }
  if (!set || !set.manifest) throw new PreconditionError(`drill: no complete set found for BACKUP_ENV=${env.BACKUP_ENV}${opts.set ? ` (${opts.set})` : ""}`);
  const free = await freeBytes(env.OPS_WORK_DIR);
  const need = env.BACKUP_MIN_FREE_FACTOR * set.bytes;
  if (free < need) throw new PreconditionError(`drill: not enough free space in OPS_WORK_DIR (${formatBytes(free)} free, need ${formatBytes(need)})`);

  const manifest: Manifest = { ...set.manifest, items: set.manifest.items.filter((i) => selected(only, i.kind, i.name)) };
  const startedAt = ctx.now();
  const t0 = Date.now();
  const stamp = stampOf(startedAt);
  const scratch = join(env.OPS_WORK_DIR, `drill-${stamp}`);
  const created: string[] = [];
  const results: DrillItemResult[] = [];
  await rm(scratch, { recursive: true, force: true });
  await ensureDir(scratch);
  ctx.log(`drill ${set.prefix} (${manifest.items.length} items)`);
  try {
    for (const item of manifest.items) {
      const t = Date.now();
      const res: DrillItemResult = { key: item.key, ok: false };
      try {
        const { plainFile, findings } = await fetchAndDecrypt(ctx.target, set, item, scratch, env.BACKUP_AGE_IDENTITY_FILE);
        res.findings = findings;
        if (findings.some((f) => f.severity === "error")) {
          results.push({ ...res, durationMs: Date.now() - t });
          continue;
        }
        if (item.kind === "pg") {
          const owner = (await databaseOwner(env, item.name)) ?? ownerFallback(item.name);
          const drillDb = `drill_${item.name}_${stamp}`;
          await dropDatabase(env, drillDb);
          await createDatabase(env, drillDb, owner);
          created.push(drillDb);
          try {
            await restoreDump(env, plainFile, drillDb, owner);
            const counts = compareCounts(item.rowCounts ?? {}, await countDatabase(env, drillDb));
            res.counts = counts;
            res.ok = counts.ok;
            res.note = `${Object.keys(item.rowCounts ?? {}).length} tablas, ${Object.values(item.rowCounts ?? {}).reduce((a, b) => a + b, 0)} filas`;
          } finally {
            await dropDatabase(env, drillDb);
          }
        } else if (item.kind === "pg_globals") {
          const text = await readFile(plainFile, "utf8");
          res.ok = /CREATE ROLE/i.test(text);
          res.note = res.ok ? `${(text.match(/CREATE ROLE/gi) ?? []).length} roles` : "sin CREATE ROLE";
        } else if (item.kind === "garage") {
          const dir = join(scratch, "garage", item.name);
          await mkdir(dir, { recursive: true, mode: 0o700 });
          await untarFile(plainFile, dir);
          const objects = compareObjects(item.objects ?? [], await walkFiles(dir));
          res.objects = objects;
          res.ok = objects.ok;
          res.note = `${(item.objects ?? []).length} objetos`;
          await rm(dir, { recursive: true, force: true });
        } else {
          const realm: unknown = JSON.parse(await readFile(plainFile, "utf8"));
          const ids = clientIdsOf(realm);
          const missing = REQUIRED_REALM_CLIENTS.filter((c) => !ids.includes(c));
          res.ok = missing.length === 0;
          res.note = missing.length === 0 ? `${ids.length} clientes` : `faltan clientes: ${missing.join(", ")}`;
        }
        await rm(plainFile, { force: true });
      } catch (e) {
        res.ok = false;
        res.note = errorText(e).slice(0, 300);
      }
      res.durationMs = Date.now() - t;
      ctx.log(`drill ${item.key} ${res.ok ? "OK" : "FALLÓ"}${res.note ? ` (${res.note})` : ""}`);
      results.push(res);
    }
  } finally {
    for (const db of created) await dropDatabase(env, db).catch(() => undefined);
    await rm(scratch, { recursive: true, force: true });
  }
  const left = await listDatabases(env, `drill_`).catch(() => [] as string[]);
  const leftOurs = left.filter((d) => d.endsWith(`_${stamp}`));
  const finishedAt = ctx.now();
  const summary = summarizeDrill(manifest, results, startedAt, finishedAt);
  let ok = summary.ok && leftOurs.length === 0;
  const json = { ...summary.json, ok, drillDatabasesLeft: leftOurs.length, partial: (only?.length ?? 0) > 0, target: ctx.target.kind };
  const markdown = leftOurs.length === 0 ? summary.markdown : `${summary.markdown}\nBases de simulacro sin borrar: ${leftOurs.join(", ")}\n`;
  try {
    await ctx.target.put(`${set.prefix}drill/${stamp}.json`, Readable.from([Buffer.from(`${JSON.stringify(json, null, 2)}\n`)]));
    await ctx.target.put(`${set.prefix}drill/${stamp}.md`, Readable.from([Buffer.from(markdown)]));
  } catch (e) {
    ok = false;
    ctx.log(`drill: could not store the report next to the set: ${errorText(e)}`);
  }
  if (opts.reportDir) {
    await ensureDir(opts.reportDir);
    await writeFile(join(opts.reportDir, "report.md"), markdown, { mode: 0o600 });
    await writeFile(join(opts.reportDir, "report.json"), `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 });
  }
  ctx.log(`drill ${set.prefix} ${ok ? "OK" : "FALLÓ"} in ${Date.now() - t0} ms`);
  return { ok, setId: set.id, stamp, markdown, json, durationMs: Date.now() - t0 };
}

/** CLI wrapper: exit 1 when the drill failed. */
export async function drillOrFail(ctx: OpsContext, opts: DrillOptions): Promise<DrillOutcome> {
  const out = await runDrill(ctx, opts);
  if (!out.ok) throw new CheckFailedError(`drill ${out.setId}: FALLÓ`);
  return out;
}
