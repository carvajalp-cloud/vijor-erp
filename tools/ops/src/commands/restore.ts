/**
 * `ops restore --mode drill|replace` (D19). `drill` = `ops drill`. `replace` overwrites live data and is only for
 * the runbook (`backup-restore.md` §replace): needs `--confirm <BACKUP_ENV>`, refuses `BACKUP_ENV=dev`, and the
 * target service must be stopped. Databases: restored into `restore_<db>_<stamp>`, counts checked, then the live
 * database is renamed `<db>_pre_<stamp>` (kept unless `--drop-previous`) and the restored one takes its name.
 * Buckets: objects copied back (never deletes). Roles and the realm JSON are never replaced automatically.
 * `--set latest` without `--only` takes the newest full set (`chooseReplaceSet`).
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { copyDirToBucket, untarFile } from "../adapters/garage.js";
import {
  adminQuery,
  countDatabase,
  createDatabase,
  databaseOwner,
  dropDatabase,
  renameDatabase,
  restoreDump,
  terminateConnections,
} from "../adapters/postgres.js";
import { CheckFailedError, PreconditionError, ensureDir, errorText, stampOf } from "../adapters/support.js";
import { compareCounts } from "../domain/manifest.js";

import { selected, type OpsContext, type Selector } from "./context.js";
import { fetchAndDecrypt, ownerFallback, requireIdentity } from "./drill.js";
import { chooseSet, listSets, type SetInfo } from "./sets.js";

export interface ReplaceOptions {
  confirm: string | undefined;
  set?: string | undefined;
  only?: Selector[] | null | undefined;
  dropPrevious?: boolean | undefined;
}

export interface ReplaceRow {
  key: string;
  ok: boolean;
  note: string;
}

/**
 * Set for `--mode replace`. An explicit id must be done. `--set latest` (default) without `--only` = the newest
 * FULL set (like drill/verify via `chooseSet`): a newer partial `backup --only` set is never picked, or only its
 * items would be restored. With `--only`, the newest done set that holds EVERY selected item (like `chooseSet` with
 * `requiredKeys`), so a newer partial set holding only some of them is never picked and nothing is skipped
 * silently: each named selector (`pg:<db>`, `garage:<bucket>`) must be in the set, and a whole-kind selector
 * (`pg`, `garage`) needs a FULL set (only a full set defines "every database/bucket") with at least one such item.
 * No such set = null (the CLI refuses; name the set with `--set <id>` to restore from a partial one).
 */
export function chooseReplaceSet(sets: readonly SetInfo[], which: string | undefined, only: readonly Selector[] | null): SetInfo | null {
  if (which && which !== "latest") return chooseSet(sets, which, null);
  if (!only || only.length === 0) return chooseSet(sets, "latest", null);
  const needsFull = only.some((sel) => sel.name === null);
  const covers = (s: SetInfo): boolean =>
    only.every((sel) => s.manifest?.items.some((i) => i.kind === sel.kind && (sel.name === null || i.name === sel.name)) ?? false);
  return [...sets].reverse().find((s) => s.done && s.manifest && (!needsFull || s.full) && covers(s)) ?? null;
}

export async function runRestoreReplace(ctx: OpsContext, opts: ReplaceOptions): Promise<ReplaceRow[]> {
  const env = ctx.env;
  if (env.BACKUP_ENV === "dev") throw new PreconditionError("restore --mode replace is refused with BACKUP_ENV=dev (use ops drill)");
  if (opts.confirm !== env.BACKUP_ENV) throw new PreconditionError(`restore --mode replace needs --confirm ${env.BACKUP_ENV}`);
  await requireIdentity(env.BACKUP_AGE_IDENTITY_FILE);
  const only = opts.only && opts.only.length > 0 ? opts.only : null;
  if (only?.some((s) => s.kind === "pg_globals" || s.kind === "keycloak_realm")) {
    throw new PreconditionError("roles and the realm JSON are never replaced automatically (backup-restore.md: restore the keycloak database instead)");
  }
  const sets = await listSets(ctx.target, env.BACKUP_ENV);
  const set = chooseReplaceSet(sets, opts.set, only);
  if (!set || !set.manifest) throw new PreconditionError("restore: no complete set with the selected items");
  const items = set.manifest.items.filter((i) => (i.kind === "pg" || i.kind === "garage") && selected(only, i.kind, i.name));
  const stamp = stampOf(ctx.now());
  const scratch = join(env.OPS_WORK_DIR, `restore-${stamp}`);
  await ensureDir(scratch);
  const rows: ReplaceRow[] = [];
  try {
    for (const item of items) {
      try {
        const { plainFile, findings } = await fetchAndDecrypt(ctx.target, set, item, scratch, env.BACKUP_AGE_IDENTITY_FILE);
        const errs = findings.filter((f) => f.severity === "error");
        if (errs.length > 0) {
          rows.push({ key: item.key, ok: false, note: errs.map((f) => f.code).join(", ") });
          continue;
        }
        if (item.kind === "pg") {
          const db = item.name;
          const owner = (await databaseOwner(env, db)) ?? ownerFallback(db);
          const tmpDb = `restore_${db}_${stamp}`;
          await dropDatabase(env, tmpDb);
          await createDatabase(env, tmpDb, owner);
          try {
            await restoreDump(env, plainFile, tmpDb, owner);
            const cmp = compareCounts(item.rowCounts ?? {}, await countDatabase(env, tmpDb));
            if (!cmp.ok) throw new Error(`row counts differ: ${cmp.mismatches.map((m) => m.table).join(", ")}`);
          } catch (e) {
            await dropDatabase(env, tmpDb);
            throw e;
          }
          const exists = (await adminQuery(env, `select 1 from pg_database where datname = '${db}'`)).length > 0;
          const previous = `${db}_pre_${stamp}`;
          if (exists) {
            await terminateConnections(env, db);
            await renameDatabase(env, db, previous);
          }
          await renameDatabase(env, tmpDb, db);
          if (exists && opts.dropPrevious) await dropDatabase(env, previous);
          const note = exists ? (opts.dropPrevious ? "reemplazada (anterior borrada)" : `reemplazada (anterior guardada como ${previous})`) : "creada";
          rows.push({ key: item.key, ok: true, note });
        } else {
          const dir = join(scratch, "garage", item.name);
          await mkdir(dir, { recursive: true, mode: 0o700 });
          await untarFile(plainFile, dir);
          await copyDirToBucket(env, dir, item.name);
          rows.push({ key: item.key, ok: true, note: `${(item.objects ?? []).length} objetos copiados (no se borró nada)` });
        }
        await rm(plainFile, { force: true });
      } catch (e) {
        rows.push({ key: item.key, ok: false, note: errorText(e).slice(0, 300) });
      }
      const last = rows[rows.length - 1];
      ctx.log(`restore ${item.key}: ${last?.ok ? "OK" : "FALLÓ"} ${last?.note ?? ""}`);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  if (rows.length === 0) throw new PreconditionError("restore: nothing selected");
  if (rows.some((r) => !r.ok)) throw new CheckFailedError(`restore: ${rows.filter((r) => !r.ok).length} item(s) failed`);
  return rows;
}
