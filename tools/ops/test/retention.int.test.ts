/** Retention on a local target in a temp dir (no Docker): real listing, DONE checks, deletion, pruning. */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LocalTarget } from "../src/adapters/local.js";
import { runRetention } from "../src/commands/retention.js";
import { chooseSet, listSets } from "../src/commands/sets.js";

import { ctxFor, testEnv, writeSet } from "./helpers.js";

describe("ops retention (local target)", () => {
  let dir: string;
  let target: LocalTarget;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ops-retention-"));
    target = new LocalTarget(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps 7 daily, deletes the rest, keeps a recent partial set, deletes a stale incomplete one", async () => {
    for (let d = 1; d <= 10; d++) await writeSet(target, "dev", `2026-11-${String(d).padStart(2, "0")}T0700Z`, "full");
    await writeSet(target, "dev", "2026-11-10T0800Z", "partial"); // --only backup: never "complete"
    await writeSet(target, "dev", "2026-11-07T0300Z", "incomplete"); // no DONE, > 48 h
    await writeSet(target, "prod", "2026-01-01T0700Z", "full"); // other env untouched
    const env = testEnv({ BACKUP_RETENTION_DAILY: "7", BACKUP_RETENTION_WEEKLY: "0", BACKUP_RETENTION_MONTHLY: "0", BACKUP_RETENTION_YEARLY: "0" });
    const ctx = ctxFor(env, target, () => new Date("2026-11-10T09:00:00Z"));

    const sets = await listSets(target, "dev");
    expect(sets).toHaveLength(12);
    expect(sets.filter((s) => s.full)).toHaveLength(10);
    expect(sets.find((s) => s.id === "2026-11-10T0800Z")?.done).toBe(true);
    expect(chooseSet(sets, "latest", null)?.id).toBe("2026-11-10T0700Z"); // newest FULL set
    expect(chooseSet(sets, "latest", ["pg/vijor_catalogo.dump.age"])?.id).toBe("2026-11-10T0800Z");
    expect(chooseSet(sets, "2026-11-07T0300Z", null)).toBeNull();

    const dry = await runRetention(ctx, { dryRun: true });
    expect(dry.plan.delete).toEqual(["2026-11-01T0700Z", "2026-11-02T0700Z", "2026-11-03T0700Z", "2026-11-07T0300Z"]);
    expect(dry.plan.reasons["2026-11-07T0300Z"]).toBe("incomplete_stale");
    expect(dry.plan.reasons["2026-11-10T0800Z"]).toBe("incomplete_recent");
    expect(dry.plan.reasons["2026-11-10T0700Z"]).toBe("newest");
    expect(await listSets(target, "dev")).toHaveLength(12); // dry run deletes nothing

    const real = await runRetention(ctx, { dryRun: false });
    expect(real.deletedObjects).toBe(3 * 6 + 5);
    const left = (await readdir(join(dir, "dev"))).sort();
    expect(left).toEqual([
      "2026-11-04T0700Z",
      "2026-11-05T0700Z",
      "2026-11-06T0700Z",
      "2026-11-07T0700Z",
      "2026-11-08T0700Z",
      "2026-11-09T0700Z",
      "2026-11-10T0700Z",
      "2026-11-10T0800Z",
    ]);
    expect(await listSets(target, "prod")).toHaveLength(1);
  });

  it("a set whose DONE does not match its manifest is not complete", async () => {
    await writeSet(target, "dev", "2026-11-08T0700Z", "full");
    const { Readable } = await import("node:stream");
    await target.put("dev/2026-11-08T0700Z/DONE", Readable.from([Buffer.from("0".repeat(64))]));
    const sets = await listSets(target, "dev");
    expect(sets[0]?.done).toBe(false);
    expect(sets[0]?.full).toBe(false);
  });
});
