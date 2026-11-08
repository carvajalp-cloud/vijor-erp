/**
 * Reading sets from a target: `<BACKUP_ENV>/<setId>/…`, completeness (`DONE` = sha256(manifest.json)),
 * full vs partial sets (`--only` backups are partial: never "complete" for retention, never the default drill set).
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sha256Text } from "../adapters/support.js";
import type { BackupTarget } from "../adapters/target.js";
import { isCompleteSet, manifestSchema, type Manifest } from "../domain/manifest.js";

const SET_ID = /^\d{4}-\d{2}-\d{2}T\d{4}Z$/;

export interface SetInfo {
  id: string;
  prefix: string; // "<env>/<id>/"
  objects: { key: string; bytes: number }[]; // keys relative to the set
  bytes: number;
  done: boolean; // DONE present and equal to sha256(manifest.json)
  manifest: Manifest | null;
  manifestText: string | null;
  full: boolean; // done and every kind present (pg, pg_globals, garage, keycloak_realm)
}

export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "vijor-ops-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function readTargetText(target: BackupTarget, key: string, tmp: string): Promise<string> {
  const file = join(tmp, `t-${Math.random().toString(36).slice(2)}`);
  await target.get(key, file);
  const text = await readFile(file, "utf8");
  await rm(file, { force: true });
  return text;
}

export function isFullManifest(m: Manifest): boolean {
  const kinds = new Set(m.items.map((i) => i.kind));
  return kinds.has("pg") && kinds.has("pg_globals") && kinds.has("garage") && kinds.has("keycloak_realm");
}

/** Every set of `envName`, sorted by id ascending, with manifests of the sets that have a DONE marker. */
export async function listSets(target: BackupTarget, envName: string): Promise<SetInfo[]> {
  const all = await target.list(`${envName}/`);
  const groups = new Map<string, { key: string; bytes: number }[]>();
  for (const o of all) {
    const parts = o.key.split("/");
    const id = parts[1];
    if (parts[0] !== envName || !id || !SET_ID.test(id) || parts.length < 3) continue;
    const list = groups.get(id) ?? [];
    list.push({ key: parts.slice(2).join("/"), bytes: o.bytes });
    groups.set(id, list);
  }
  const ids = [...groups.keys()].sort();
  return withTempDir(async (tmp) => {
    const out: SetInfo[] = [];
    for (const id of ids) {
      const objects = groups.get(id) ?? [];
      const prefix = `${envName}/${id}/`;
      const keys = objects.map((o) => o.key);
      let manifest: Manifest | null = null;
      let manifestText: string | null = null;
      let done = false;
      if (keys.includes("DONE") && keys.includes("manifest.json")) {
        try {
          manifestText = await readTargetText(target, `${prefix}manifest.json`, tmp);
          const doneText = await readTargetText(target, `${prefix}DONE`, tmp);
          done = isCompleteSet(keys, sha256Text(manifestText), doneText);
          const parsed = manifestSchema.safeParse(JSON.parse(manifestText));
          manifest = parsed.success ? parsed.data : null;
          if (!manifest) done = false;
        } catch {
          done = false;
        }
      }
      out.push({
        id,
        prefix,
        objects,
        bytes: objects.reduce((s, o) => s + o.bytes, 0),
        done,
        manifest,
        manifestText,
        full: done && manifest !== null && isFullManifest(manifest),
      });
    }
    return out;
  });
}

/**
 * `--set latest` (default): newest full set; with item keys required (`--only`), the newest done set containing
 * all of them. An explicit id must be done.
 */
export function chooseSet(sets: readonly SetInfo[], which: string | undefined, requiredKeys: readonly string[] | null): SetInfo | null {
  if (which && which !== "latest") {
    const s = sets.find((x) => x.id === which);
    return s && s.done ? s : null;
  }
  const candidates = [...sets].reverse().filter((s) => s.done && s.manifest);
  if (!requiredKeys) return candidates.find((s) => s.full) ?? null;
  return candidates.find((s) => requiredKeys.every((k) => s.manifest?.items.some((i) => i.key === k))) ?? null;
}

export async function hasCurrentFile(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}
