/**
 * Daemon scheduler (CONTRACT §14), plain vitest, no Docker: fake clock (OPS_CLOCK semantics), fake runner, the
 * real state reader on a local target in a temp dir.
 */
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LocalTarget } from "../src/adapters/local.js";
import { silentLogger } from "../src/adapters/support.js";
import type { BackupResult } from "../src/commands/backup.js";
import { OpsMetrics, Scheduler, drillStampToDate, startMetricsServer, stateFromTarget, type Runner } from "../src/commands/daemon.js";
import { parseOpsClock } from "../src/env.js";

import { ManualClock, setIdAt, writeSet } from "./helpers.js";

const CFG = { backupHourPa: 2, drillDay: 1, drillHourPa: 4, drillEnabled: true };

class FakeRunner implements Runner {
  calls: string[] = [];
  failBackups = 0;
  constructor(
    private readonly target: LocalTarget,
    private readonly clock: ManualClock,
  ) {}
  state() {
    return stateFromTarget(this.target, "dev");
  }
  async backup(): Promise<BackupResult> {
    const at = this.clock.now().toISOString();
    this.calls.push(`backup@${at}`);
    if (this.failBackups > 0) {
      this.failBackups--;
      throw new Error("injected failure");
    }
    const id = setIdAt(at);
    await writeSet(this.target, "dev", id, "full");
    return { setId: id, key: `dev/${id}/`, partial: false, items: 4, bytes: 300, durationMs: 1000, kinds: ["pg", "pg_globals", "garage", "keycloak_realm"] };
  }
  retention(): Promise<void> {
    this.calls.push(`retention@${this.clock.now().toISOString()}`);
    return Promise.resolve();
  }
  drill(): Promise<{ ok: boolean }> {
    this.calls.push(`drill@${this.clock.now().toISOString()}`);
    return Promise.resolve({ ok: true });
  }
}

describe("ops daemon scheduler (fake clock, fake runner)", () => {
  let dir: string;
  let target: LocalTarget;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ops-daemon-"));
    target = new LocalTarget(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("catch-up backup at boot when the newest complete set is older than 26 h, then retention", async () => {
    await writeSet(target, "dev", "2026-11-06T0700Z", "full"); // > 26 h before now
    const clock = new ManualClock(new Date("2026-11-08T10:00:00Z"));
    const runner = new FakeRunner(target, clock);
    const s = new Scheduler(clock, runner, CFG, new OpsMetrics("local"), silentLogger);
    await s.boot();
    expect(s.nextBackup?.toISOString()).toBe("2026-11-08T10:00:00.000Z");
    await s.tick();
    expect(runner.calls).toEqual(["backup@2026-11-08T10:00:00.000Z", "retention@2026-11-08T10:00:00.000Z"]);
    expect(s.nextBackup?.toISOString()).toBe("2026-11-09T07:00:00.000Z");
    expect(s.metrics.render()).toMatch(/vijor_backup_last_success_timestamp_seconds\{kind="set"\} \d+/);
    expect(s.metrics.setsComplete).toBe(2);
  });

  it("no catch-up with a fresh set; backup at 02:00 Panamá (07:00Z)", async () => {
    await writeSet(target, "dev", "2026-11-08T0700Z", "full");
    const clock = new ManualClock(new Date("2026-11-08T10:00:00Z"));
    const runner = new FakeRunner(target, clock);
    const s = new Scheduler(clock, runner, CFG, new OpsMetrics("local"), silentLogger);
    await s.boot();
    expect(s.nextBackup?.toISOString()).toBe("2026-11-09T07:00:00.000Z");
    await s.tick();
    expect(runner.calls).toEqual([]);
    clock.set("2026-11-09T07:00:00Z");
    await s.tick();
    expect(runner.calls).toEqual(["backup@2026-11-09T07:00:00.000Z", "retention@2026-11-09T07:00:00.000Z"]);
  });

  it("retries at +15 min and +45 min, never runs retention after a failure, then waits for the next day", async () => {
    await writeSet(target, "dev", "2026-11-08T0700Z", "full");
    const clock = new ManualClock(new Date("2026-11-08T08:00:00Z"));
    const runner = new FakeRunner(target, clock);
    const metrics = new OpsMetrics("local");
    const s = new Scheduler(clock, runner, CFG, metrics, silentLogger);
    await s.boot();
    runner.failBackups = 3;
    clock.set("2026-11-09T07:00:00Z");
    await s.tick();
    expect(s.nextBackup?.toISOString()).toBe("2026-11-09T07:15:00.000Z");
    expect(metrics.lastFailure).toBe(Date.parse("2026-11-09T07:00:00Z") / 1000);
    clock.set("2026-11-09T07:10:00Z");
    await s.tick(); // not yet
    clock.set("2026-11-09T07:15:00Z");
    await s.tick();
    expect(s.nextBackup?.toISOString()).toBe("2026-11-09T07:45:00.000Z");
    clock.set("2026-11-09T07:45:00Z");
    await s.tick();
    expect(s.nextBackup?.toISOString()).toBe("2026-11-10T07:00:00.000Z");
    expect(runner.calls).toEqual(["backup@2026-11-09T07:00:00.000Z", "backup@2026-11-09T07:15:00.000Z", "backup@2026-11-09T07:45:00.000Z"]);
    // the next day succeeds: retention only now
    clock.set("2026-11-10T07:00:00Z");
    await s.tick();
    expect(runner.calls.slice(3)).toEqual(["backup@2026-11-10T07:00:00.000Z", "retention@2026-11-10T07:00:00.000Z"]);
    expect(s.retryStage).toBe(0);
  });

  it("a retry that succeeds resets the stage and runs retention", async () => {
    await writeSet(target, "dev", "2026-11-08T0700Z", "full");
    const clock = new ManualClock(new Date("2026-11-08T08:00:00Z"));
    const runner = new FakeRunner(target, clock);
    const s = new Scheduler(clock, runner, CFG, new OpsMetrics("local"), silentLogger);
    await s.boot();
    runner.failBackups = 1;
    clock.set("2026-11-09T07:00:00Z");
    await s.tick();
    clock.set("2026-11-09T07:15:00Z");
    await s.tick();
    expect(runner.calls).toEqual(["backup@2026-11-09T07:00:00.000Z", "backup@2026-11-09T07:15:00.000Z", "retention@2026-11-09T07:15:00.000Z"]);
    expect(s.nextBackup?.toISOString()).toBe("2026-11-10T07:00:00.000Z");
  });

  it("drill at nextDrillAt (day 1, 04:00 Panamá = 09:00Z), one operation per tick", async () => {
    await writeSet(target, "dev", "2026-11-30T0700Z", "full");
    const clock = new ManualClock(new Date("2026-11-30T12:00:00Z"));
    const runner = new FakeRunner(target, clock);
    const metrics = new OpsMetrics("local");
    const s = new Scheduler(clock, runner, CFG, metrics, silentLogger);
    await s.boot();
    expect(s.nextDrill?.toISOString()).toBe("2026-12-01T09:00:00.000Z");
    clock.set("2026-12-01T09:30:00Z"); // backup (07:00Z) and drill both due
    await s.tick();
    expect(runner.calls).toEqual(["backup@2026-12-01T09:30:00.000Z", "retention@2026-12-01T09:30:00.000Z"]);
    await s.tick();
    expect(runner.calls[2]).toBe("drill@2026-12-01T09:30:00.000Z");
    expect(s.nextDrill?.toISOString()).toBe("2027-01-01T09:00:00.000Z");
    expect(metrics.drillLastSuccess).toBe(Date.parse("2026-12-01T09:30:00Z") / 1000);
  });

  it("drill disabled: never runs", async () => {
    await writeSet(target, "dev", "2026-11-30T0700Z", "full");
    const clock = new ManualClock(new Date("2026-12-01T08:00:00Z"));
    const runner = new FakeRunner(target, clock);
    const s = new Scheduler(clock, runner, { ...CFG, drillEnabled: false }, new OpsMetrics("local"), silentLogger);
    await s.boot();
    clock.set("2026-12-01T09:30:00Z");
    await s.tick();
    expect(runner.calls).toEqual([]);
  });

  it("state reads the newest drill report with ok: true; OPS_CLOCK drives the scheduler", async () => {
    await writeSet(target, "dev", "2026-11-08T0700Z", "full");
    await target.put("dev/2026-11-08T0700Z/drill/202611080900.json", Readable.from([Buffer.from('{"ok":true}')]));
    await target.put("dev/2026-11-08T0700Z/drill/202611081000.json", Readable.from([Buffer.from('{"ok":false}')]));
    const st = await stateFromTarget(target, "dev");
    expect(st.lastDrillAt?.toISOString()).toBe("2026-11-08T09:00:00.000Z");
    expect(st.setsComplete).toBe(1);
    expect(drillStampToDate("x")).toBeNull();

    let real = 0;
    const now = parseOpsClock("2026-11-09T06:59:00Z,60", () => real);
    const runner = new FakeRunner(target, new ManualClock(new Date(0)));
    const s = new Scheduler({ now }, runner, CFG, new OpsMetrics("local"), silentLogger);
    await s.boot();
    await s.tick();
    expect(runner.calls).toEqual([]);
    real += 2000; // 2 s real = 2 min fake
    await s.tick();
    expect(runner.calls).toHaveLength(2);
  });

  it("/healthz and /metrics", async () => {
    const clock = new ManualClock(new Date("2026-11-08T10:00:00Z"));
    const s = new Scheduler(clock, new FakeRunner(target, clock), CFG, new OpsMetrics("azure"), silentLogger);
    const server = startMetricsServer(0, s);
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as AddressInfo).port;
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(503);
    await s.boot();
    await s.tick();
    expect(await (await fetch(`http://127.0.0.1:${port}/healthz`)).text()).toBe("ok");
    const m = await (await fetch(`http://127.0.0.1:${port}/metrics`)).text();
    expect(m).toContain('vijor_backup_target_info{target="azure"} 1');
    expect((await fetch(`http://127.0.0.1:${port}/x`)).status).toBe(404);
    await new Promise<void>((r) => server.close(() => r()));
  });
});
