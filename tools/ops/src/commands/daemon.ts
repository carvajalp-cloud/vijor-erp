/**
 * `ops daemon` (CONTRACT §14): one in-process loop (tick 30 s, one operation at a time), daily backup at
 * BACKUP_HOUR_PA (Panamá), retries at +15 and +45 min, retention only after a successful backup, monthly drill,
 * catch-up backup at boot when the newest complete set is older than 26 h. `/healthz` and `/metrics` on
 * OPS_METRICS_PORT. Clock and runner are injected (tests use a fake clock and a fake runner).
 */
import { readdir, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { join } from "node:path";

import { errorText, type Logger } from "../adapters/support.js";
import type { BackupTarget } from "../adapters/target.js";
import { nextBackupAt, nextDrillAt, parseSetId, shouldCatchUp } from "../domain/schedule.js";
import { parseOpsClock, type OpsEnv } from "../env.js";

import { runBackup, type BackupResult } from "./backup.js";
import type { ItemKind, OpsContext } from "./context.js";
import { runDrill } from "./drill.js";
import { runRetention } from "./retention.js";
import { listSets, readTargetText, withTempDir } from "./sets.js";

export interface Clock {
  now(): Date;
}

export interface RunnerState {
  lastCompleteAt: Date | null;
  lastDrillAt: Date | null;
  setsComplete: number;
  lastSetBytes: number;
}

export interface Runner {
  state(): Promise<RunnerState>;
  backup(): Promise<BackupResult>;
  retention(): Promise<void>;
  drill(): Promise<{ ok: boolean }>;
}

export interface SchedulerConfig {
  backupHourPa: number;
  drillDay: number;
  drillHourPa: number;
  drillEnabled: boolean;
}

export const RETRY_OFFSETS_MS = [15 * 60_000, 45 * 60_000] as const;

/** Backup metrics of §10.1 (Prometheus text 0.0.4, no dependency). */
export class OpsMetrics {
  lastSuccess: Partial<Record<"set" | ItemKind, number>> = {};
  lastFailure: number | null = null;
  lastSetBytes = 0;
  lastDurationSeconds = 0;
  drillLastSuccess: number | null = null;
  setsComplete = 0;

  constructor(readonly target: string) {}

  render(): string {
    const out: string[] = [];
    const gauge = (name: string, help: string, samples: [string, number][]): void => {
      out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
      for (const [labels, v] of samples) out.push(`${name}${labels} ${Number.isFinite(v) ? v : "NaN"}`);
    };
    gauge(
      "vijor_backup_last_success_timestamp_seconds",
      "Unix time of the last successful backup per kind (set = complete set).",
      Object.entries(this.lastSuccess)
        .filter((e): e is [string, number] => typeof e[1] === "number")
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]): [string, number] => [`{kind="${k}"}`, v]),
    );
    gauge("vijor_backup_last_failure_timestamp_seconds", "Unix time of the last failed backup (0 = none).", [["", this.lastFailure ?? 0]]);
    gauge("vijor_backup_last_set_bytes", "Bytes of the last complete set.", [["", this.lastSetBytes]]);
    gauge("vijor_backup_last_duration_seconds", "Duration of the last successful backup.", [["", this.lastDurationSeconds]]);
    gauge("vijor_backup_drill_last_success_timestamp_seconds", "Unix time of the last successful restore drill (0 = none).", [["", this.drillLastSuccess ?? 0]]);
    gauge("vijor_backup_sets_complete", "Complete sets on the target.", [["", this.setsComplete]]);
    gauge("vijor_backup_target_info", "Backup target in use.", [[`{target="${this.target}"}`, 1]]);
    return `${out.join("\n")}\n`;
  }
}

export class Scheduler {
  nextBackup: Date | null = null;
  nextDrill: Date | null = null;
  /** Scheduled time of the first attempt of the current backup (retries are relative to it). */
  private attemptBase: Date | null = null;
  retryStage = 0;
  busy = false;
  lastTickRealMs = 0;
  readonly history: string[] = [];

  constructor(
    private readonly clock: Clock,
    private readonly runner: Runner,
    private readonly cfg: SchedulerConfig,
    readonly metrics: OpsMetrics,
    private readonly log: Logger,
  ) {}

  private note(msg: string): void {
    this.history.push(`${this.clock.now().toISOString()} ${msg}`);
    this.log(msg);
  }

  async boot(): Promise<void> {
    const now = this.clock.now();
    const st = await this.runner.state();
    this.metrics.setsComplete = st.setsComplete;
    this.metrics.lastSetBytes = st.lastSetBytes;
    if (st.lastCompleteAt) this.metrics.lastSuccess.set = Math.floor(st.lastCompleteAt.getTime() / 1000);
    if (st.lastDrillAt) this.metrics.drillLastSuccess = Math.floor(st.lastDrillAt.getTime() / 1000);
    if (shouldCatchUp(st.lastCompleteAt, now)) {
      this.nextBackup = now;
      this.note(`boot: catch-up backup (last complete ${st.lastCompleteAt ? st.lastCompleteAt.toISOString() : "none"})`);
    } else {
      this.nextBackup = nextBackupAt(now, this.cfg.backupHourPa);
    }
    this.attemptBase = this.nextBackup;
    this.nextDrill = nextDrillAt(now, this.cfg.drillDay, this.cfg.drillHourPa);
    this.note(`boot: next backup ${this.nextBackup.toISOString()}, next drill ${this.nextDrill.toISOString()}`);
  }

  async tick(): Promise<void> {
    this.lastTickRealMs = Date.now();
    if (this.busy || !this.nextBackup || !this.nextDrill) return;
    this.busy = true;
    try {
      const now = this.clock.now();
      if (now.getTime() >= this.nextBackup.getTime()) await this.doBackup();
      else if (this.cfg.drillEnabled && now.getTime() >= this.nextDrill.getTime()) await this.doDrill();
    } finally {
      this.busy = false;
      this.lastTickRealMs = Date.now();
    }
  }

  private async doBackup(): Promise<void> {
    this.note(`backup: start (attempt ${this.retryStage + 1})`);
    try {
      const r = await this.runner.backup();
      const end = this.clock.now();
      const ts = Math.floor(end.getTime() / 1000);
      this.metrics.lastSuccess.set = ts;
      for (const k of r.kinds) this.metrics.lastSuccess[k] = ts;
      this.metrics.lastSetBytes = r.bytes;
      this.metrics.lastDurationSeconds = Math.round(r.durationMs / 1000);
      this.note(`backup: ok ${r.setId}`);
      try {
        await this.runner.retention();
        this.note("retention: ok");
      } catch (e) {
        this.note(`retention: failed ${errorText(e)}`);
      }
      try {
        this.metrics.setsComplete = (await this.runner.state()).setsComplete;
      } catch {
        // metrics only
      }
      this.retryStage = 0;
      this.nextBackup = nextBackupAt(end, this.cfg.backupHourPa);
      this.attemptBase = this.nextBackup;
    } catch (e) {
      const now = this.clock.now();
      this.metrics.lastFailure = Math.floor(now.getTime() / 1000);
      const base = this.attemptBase ?? now;
      const offset = RETRY_OFFSETS_MS[this.retryStage];
      if (offset !== undefined) {
        this.retryStage++;
        this.nextBackup = new Date(base.getTime() + offset);
        this.note(`backup: failed (${errorText(e)}); retry at ${this.nextBackup.toISOString()}`);
      } else {
        this.retryStage = 0;
        this.nextBackup = nextBackupAt(now, this.cfg.backupHourPa);
        this.attemptBase = this.nextBackup;
        this.note(`backup: failed (${errorText(e)}); next attempt ${this.nextBackup.toISOString()}`);
      }
    }
  }

  private async doDrill(): Promise<void> {
    this.note("drill: start");
    const now = this.clock.now();
    try {
      const r = await this.runner.drill();
      if (r.ok) this.metrics.drillLastSuccess = Math.floor(this.clock.now().getTime() / 1000);
      this.note(`drill: ${r.ok ? "ok" : "failed"}`);
    } catch (e) {
      this.note(`drill: failed (${errorText(e)})`);
    }
    this.nextDrill = nextDrillAt(now, this.cfg.drillDay, this.cfg.drillHourPa);
  }

  healthy(realNowMs = Date.now()): boolean {
    return this.lastTickRealMs > 0 && realNowMs - this.lastTickRealMs < 120_000;
  }
}

/** Drill report keys look like `drill/<yyyymmddhhmm>.json`. */
export function drillStampToDate(stamp: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(stamp);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])));
}

/** State from the target listing: newest full set, newest drill report with `ok: true`. */
export async function stateFromTarget(target: BackupTarget, envName: string): Promise<RunnerState> {
  const sets = await listSets(target, envName);
  const full = sets.filter((s) => s.full);
  const last = full[full.length - 1];
  let lastCompleteAt: Date | null = null;
  if (last) {
    const fin = last.manifest ? Date.parse(last.manifest.finishedAt) : NaN;
    lastCompleteAt = Number.isFinite(fin) ? new Date(fin) : parseSetId(last.id);
  }
  let lastDrillAt: Date | null = null;
  const reports = sets
    .flatMap((s) => s.objects.filter((o) => /^drill\/\d{12}\.json$/.test(o.key)).map((o) => ({ key: s.prefix + o.key, stamp: o.key.slice(6, 18) })))
    .sort((a, b) => (a.stamp < b.stamp ? 1 : -1));
  await withTempDir(async (tmp) => {
    for (const r of reports.slice(0, 20)) {
      try {
        const j = JSON.parse(await readTargetText(target, r.key, tmp)) as { ok?: unknown };
        if (j.ok === true) {
          lastDrillAt = drillStampToDate(r.stamp);
          return;
        }
      } catch {
        // unreadable report: skip
      }
    }
  });
  return { lastCompleteAt, lastDrillAt, setsComplete: full.length, lastSetBytes: last?.bytes ?? 0 };
}

export function realRunner(ctx: OpsContext): Runner {
  return {
    state: () => stateFromTarget(ctx.target, ctx.env.BACKUP_ENV),
    backup: () => runBackup(ctx),
    retention: async () => {
      await runRetention(ctx, { dryRun: false });
    },
    drill: () => runDrill(ctx),
  };
}

export function clockFromEnv(env: OpsEnv): Clock {
  if (env.OPS_CLOCK) {
    const now = parseOpsClock(env.OPS_CLOCK);
    return { now };
  }
  return { now: () => new Date() };
}

export function startMetricsServer(port: number, scheduler: Scheduler): Server {
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && path === "/healthz") {
      const ok = scheduler.healthy();
      res.writeHead(ok ? 200 : 503, { "content-type": "text/plain" }).end(ok ? "ok" : "stale");
    } else if (req.method === "GET" && path === "/metrics") {
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4" }).end(scheduler.metrics.render());
    } else res.writeHead(404, { "content-type": "text/plain" }).end("not found");
  });
  server.listen(port, "0.0.0.0");
  return server;
}

/** Long-running entry point (`CMD ["daemon"]`). Resolves on SIGTERM/SIGINT after the current operation. */
export async function runDaemon(ctx: OpsContext, clock: Clock): Promise<void> {
  const env = ctx.env;
  // Leftover scratch of an aborted run (SIGTERM mid-upload): the incomplete set itself is cleaned by retention.
  try {
    for (const e of await readdir(env.OPS_WORK_DIR)) await rm(join(env.OPS_WORK_DIR, e), { recursive: true, force: true });
  } catch {
    // no scratch dir yet
  }
  const metrics = new OpsMetrics(ctx.target.kind);
  const scheduler = new Scheduler(
    clock,
    realRunner({ ...ctx, now: () => clock.now() }),
    { backupHourPa: env.BACKUP_HOUR_PA, drillDay: env.BACKUP_DRILL_DAY, drillHourPa: env.BACKUP_DRILL_HOUR_PA, drillEnabled: env.BACKUP_DRILL_ENABLED },
    metrics,
    ctx.log,
  );
  const server = startMetricsServer(env.OPS_METRICS_PORT, scheduler);
  let booted = false;
  while (!booted) {
    try {
      await scheduler.boot();
      booted = true;
    } catch (e) {
      ctx.log(`boot: target not readable (${errorText(e)}); retrying in 60 s`);
      scheduler.lastTickRealMs = Date.now();
      await new Promise((r) => setTimeout(r, 60_000));
    }
  }
  await scheduler.tick();
  const timer = setInterval(() => void scheduler.tick(), 30_000);
  await new Promise<void>((resolve) => {
    const stop = (): void => {
      clearInterval(timer);
      ctx.log("daemon: stopping");
      const wait = setInterval(() => {
        if (!scheduler.busy) {
          clearInterval(wait);
          server.close();
          resolve();
        }
      }, 500);
      setTimeout(() => {
        server.close();
        resolve();
      }, 60_000).unref();
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  });
}
