/**
 * The azure target through rclone against Azurite (D17): skipped unless AZURITE_URL is set (e.g.
 * http://vijor-p7-azurite:10000/devstoreaccount1). Uses Azurite's public development account only.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AzureTarget } from "../src/adapters/rclone-azure.js";
import { silentLogger } from "../src/adapters/support.js";
import { runBackup } from "../src/commands/backup.js";
import { parseSelectors } from "../src/commands/context.js";
import { runDrill } from "../src/commands/drill.js";
import { loadOpsEnv, type OpsEnv } from "../src/env.js";

const AZURITE_URL = process.env.AZURITE_URL;
const AZURITE_KEY = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==";

describe.skipIf(!AZURITE_URL)("azure target (Azurite)", () => {
  let dir: string;
  let env: OpsEnv;
  let target: AzureTarget;

  beforeAll(async () => {
    dir = await mkdtemp(join(process.env.OPS_INT_TMP ?? tmpdir(), "ops-int-azurite-"));
    execFileSync("age-keygen", ["-o", join(dir, "key")], { stdio: "ignore" });
    const recipient = /age1[0-9a-z]{58}/.exec(await readFile(join(dir, "key"), "utf8"))?.[0] ?? "";
    const r = loadOpsEnv({
      ...process.env,
      BACKUP_ENV: "dev",
      BACKUP_TARGET: "azure",
      AZURE_BLOB_SAS_URL: "",
      AZURE_BLOB_CONNECTION_STRING: `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${AZURITE_KEY};BlobEndpoint=${AZURITE_URL};`,
      AZURE_BLOB_CONTAINER: `vijor-int-${Date.now()}`,
      OPS_WORK_DIR: join(dir, "work"),
      BACKUP_AGE_RECIPIENTS: recipient,
      BACKUP_AGE_IDENTITY_FILE: join(dir, "key"),
    });
    if (!r.ok) throw new Error(r.errors.join("; "));
    env = r.env;
    target = AzureTarget.fromEnv(env);
  });

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("put / list / get / exists / delete", async () => {
    await target.put("dev/2026-11-08T0700Z/x.txt", Readable.from([Buffer.from("hola")]));
    expect(await target.list("dev/2026-11-08T0700Z/")).toEqual([{ key: "dev/2026-11-08T0700Z/x.txt", bytes: 4 }]);
    expect(await target.exists("dev/2026-11-08T0700Z/x.txt")).toBe(true);
    await target.get("dev/2026-11-08T0700Z/x.txt", join(dir, "x.txt"));
    expect(await readFile(join(dir, "x.txt"), "utf8")).toBe("hola");
    await target.delete(["dev/2026-11-08T0700Z/x.txt"]);
    expect(await target.exists("dev/2026-11-08T0700Z/x.txt")).toBe(false);
    expect(await target.list("nothing/")).toEqual([]);
  });

  it.skipIf(process.env.OPS_INT_STACK !== "1")("backup one database and drill it", async () => {
    const ctx = { env, target, now: () => new Date(), log: silentLogger };
    const only = parseSelectors(["pg:vijor_catalogo"]);
    const b = await runBackup(ctx, { only });
    const d = await runDrill(ctx, { set: b.setId, only });
    expect(d.ok).toBe(true);
  });
});
