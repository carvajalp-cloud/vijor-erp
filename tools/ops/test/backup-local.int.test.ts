/**
 * Backup → verify → drill against the dev stack into a local target under /tmp (CONTRACT §21). Needs the client
 * binaries (pg_dump, age, rclone): runs inside `vijor/ops` on the `vijor_default` network, see README "Integration
 * tests". Skipped unless OPS_INT_STACK=1. A partial set (one database, roles, one bucket, the realm) keeps it short;
 * the full 11 + 6 + realm proof is the lane's drill script and demo:phase7 steps 7–8.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasAgeHeader } from "../src/adapters/age.js";
import { LocalTarget } from "../src/adapters/local.js";
import { listDatabases } from "../src/adapters/postgres.js";
import { silentLogger } from "../src/adapters/support.js";
import { runBackup } from "../src/commands/backup.js";
import { parseSelectors } from "../src/commands/context.js";
import { runDrill } from "../src/commands/drill.js";
import { runRetention } from "../src/commands/retention.js";
import { listSets } from "../src/commands/sets.js";
import { runVerify } from "../src/commands/verify.js";
import { loadOpsEnv, type OpsEnv } from "../src/env.js";

const enabled = process.env.OPS_INT_STACK === "1";

describe.skipIf(!enabled)("backup + drill against the dev stack (local target)", () => {
  let dir: string;
  let env: OpsEnv;
  let target: LocalTarget;

  beforeAll(async () => {
    dir = await mkdtemp(join(process.env.OPS_INT_TMP ?? tmpdir(), "ops-int-local-"));
    execFileSync("age-keygen", ["-o", join(dir, "key")], { stdio: "ignore" });
    const recipient = /age1[0-9a-z]{58}/.exec(await readFile(join(dir, "key"), "utf8"))?.[0] ?? "";
    const r = loadOpsEnv({
      ...process.env,
      BACKUP_ENV: "dev",
      BACKUP_TARGET: "local",
      BACKUP_LOCAL_DIR: join(dir, "target"),
      OPS_WORK_DIR: join(dir, "work"),
      BACKUP_AGE_RECIPIENTS: recipient,
      BACKUP_AGE_IDENTITY_FILE: join(dir, "key"),
    });
    if (!r.ok) throw new Error(r.errors.join("; "));
    env = r.env;
    target = new LocalTarget(env.BACKUP_LOCAL_DIR);
  });

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("writes an age-encrypted set with manifest and DONE, verifies it and restores it in a drill", async () => {
    const ctx = { env, target, now: () => new Date(), log: silentLogger };
    const only = parseSelectors(["pg:vijor_catalogo", "globals", "garage:contratos", "keycloak"]);
    const b = await runBackup(ctx, { only });
    expect(b.partial).toBe(true);
    expect(b.items).toBe(4);
    const sets = await listSets(target, "dev");
    const set = sets.find((s) => s.id === b.setId);
    expect(set?.done).toBe(true);
    expect(set?.manifest?.items.map((i) => i.key)).toEqual(["pg/vijor_catalogo.dump.age", "pg/globals.sql.age", "garage/contratos.tar.age", "keycloak/realm-vijor.json.age"]);
    expect(Object.keys(set?.manifest?.items[0]?.rowCounts ?? {}).length).toBeGreaterThan(0);
    for (const i of set?.manifest?.items ?? []) {
      expect(await hasAgeHeader(join(env.BACKUP_LOCAL_DIR, ...`${set?.prefix ?? ""}${i.key}`.split("/")))).toBe(true);
    }

    const v = await runVerify(ctx, { set: b.setId });
    expect(v.decrypted).toBe(true);
    expect(v.findings.filter((f) => f.severity === "error")).toEqual([]);

    const d = await runDrill(ctx, { set: b.setId, reportDir: join(dir, "report") });
    expect(d.ok).toBe(true);
    expect(d.markdown).toMatch(/^# Simulacro de restauración /);
    expect(d.markdown).toMatch(/Resultado: OK\n$/);
    expect(await listDatabases(env, "drill_")).toEqual([]);
    expect(await target.exists(`dev/${b.setId}/drill/${d.stamp}.json`)).toBe(true);

    const r = await runRetention(ctx, { dryRun: true });
    expect(r.plan.keep).toContain(b.setId); // partial and recent: incomplete_recent
  });
});
