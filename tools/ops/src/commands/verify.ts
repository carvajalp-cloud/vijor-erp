/**
 * `ops verify --set <id|latest> [--no-decrypt]`: DONE = sha256(manifest.json), every object present with the
 * age header and the manifest's ciphertext sha256/size; with the identity file, also the plaintext sha256/size.
 */
import { access, rm } from "node:fs/promises";
import { join } from "node:path";

import { decryptToFile, hasAgeHeader } from "../adapters/age.js";
import { CheckFailedError, PreconditionError, ensureDir, fileSha256 } from "../adapters/support.js";
import { finding, type Finding } from "../domain/findings.js";
import { verifyItem } from "../domain/manifest.js";

import type { OpsContext } from "./context.js";
import { chooseSet, listSets } from "./sets.js";

export interface VerifyOutcome {
  setId: string;
  items: number;
  decrypted: boolean;
  findings: Finding[];
}

export async function runVerify(ctx: OpsContext, opts: { set?: string | undefined; decrypt?: boolean | undefined }): Promise<VerifyOutcome> {
  const env = ctx.env;
  const sets = await listSets(ctx.target, env.BACKUP_ENV);
  const wanted = opts.set ?? "latest";
  const set = wanted === "latest" ? [...sets].reverse().find((s) => s.done) ?? null : chooseSet(sets, wanted, null);
  if (!set || !set.manifest) {
    const raw = sets.find((s) => s.id === wanted);
    if (raw) throw new CheckFailedError(`verify ${raw.id}: DONE missing or different from sha256(manifest.json)`);
    throw new PreconditionError(`verify: no complete set (${wanted}) for BACKUP_ENV=${env.BACKUP_ENV}`);
  }
  let decrypt = opts.decrypt !== false;
  if (decrypt) {
    try {
      await access(env.BACKUP_AGE_IDENTITY_FILE);
    } catch {
      decrypt = false;
      ctx.log("verify: identity file not readable — ciphertext checks only");
    }
  }
  const findings: Finding[] = [];
  const scratch = join(env.OPS_WORK_DIR, `verify-${set.id}`);
  await ensureDir(scratch);
  try {
    for (const item of set.manifest.items) {
      const listed = set.objects.find((o) => o.key === item.key);
      if (!listed) {
        findings.push(finding("missing_object", item.key, "object listed in the manifest is missing from the target"));
        continue;
      }
      const file = join(scratch, item.key.replace(/\//g, "__"));
      await ctx.target.get(set.prefix + item.key, file);
      if (!(await hasAgeHeader(file))) findings.push(finding("not_age", item.key, "object does not start with the age v1 header"));
      const cipher = await fileSha256(file);
      let observed: Parameters<typeof verifyItem>[1] = { cipherSha256: cipher.sha256, cipherBytes: cipher.bytes };
      if (decrypt) {
        const plain = await decryptToFile(file, env.BACKUP_AGE_IDENTITY_FILE, `${file}.plain`);
        observed = { ...observed, plainSha256: plain.sha256, plainBytes: plain.bytes };
        await rm(`${file}.plain`, { force: true });
      }
      await rm(file, { force: true });
      findings.push(...verifyItem(item, observed));
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return { setId: set.id, items: set.manifest.items.length, decrypted: decrypt, findings };
}
