import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";

import { freshnessDeadline, reportDue } from "../domain/schedule.js";
import type { Freshness } from "../domain/types.js";

import { AccessLogService } from "./access-log.service.js";
import { LagService } from "./lag.service.js";
import { type Outcome, ReportsService, type Scope, type Skipped } from "./reports.service.js";
import { SettingsService } from "./settings.service.js";
import type { RepDb, RepEnv } from "./support.js";

export interface RunResult {
  due: { period: string; dueAt: string; late: boolean } | null;
  created: number;
  generated: string[];
  failed: string[];
  skipped: Skipped[];
}

export interface RunOptions {
  /** A dev run for one account: holds and REPORTS_ENABLED are ignored (D29). */
  accountId?: string | undefined;
  /** Dev only (demo step 11): the render step throws for this call. */
  simulateFailure?: boolean | undefined;
  /** Respect REPORTS_ENABLED (interval and `/jobs/reports`); dev runs pass false. */
  honourEnabled?: boolean | undefined;
}

/** First interval run 30 s after the service listens (§10). */
export const FIRST_RUN_DELAY_MS = 30_000;
/** A run asked for one account waits this long for the lag to drain before applying the freshness rule. */
export const SINGLE_ACCOUNT_LAG_WAIT_MS = 20_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * `ReportsSweep` (§10): the single entry `run(now, opts)` for the interval, `POST /jobs/reports` and
 * `POST /dev/reports/run`. In-process (no Redis, no BullMQ), no session advisory lock (§19 B6): rows are created with
 * `onConflictDoNothing` and claimed one at a time (`FOR UPDATE SKIP LOCKED` + lease), so two concurrent runs never
 * produce two reports. Once per Panamá day it purges the access log (D17).
 */
@Injectable()
export class SweepService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private first: NodeJS.Timeout | undefined;
  private ticking = false;
  private lastSweep: Date | null = null;
  /** How long a single-account run waits for the lag to drain (tests set 0). */
  lagWaitMs = SINGLE_ACCOUNT_LAG_WAIT_MS;
  /** Integration tests only: an interval-style run touches only these accounts (see `Scope.within`). */
  restrictTo: readonly string[] | undefined;

  constructor(
    @Inject(DB) private readonly db: RepDb,
    @Inject(ENV) private readonly env: RepEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(LagService) private readonly lag: LagService,
    @Inject(AccessLogService) private readonly accessLog: AccessLogService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.ENV_NAME === "test") return;
    this.first = setTimeout(() => void this.tick(), FIRST_RUN_DELAY_MS);
    this.first.unref();
    this.timer = setInterval(() => void this.tick(), this.env.REPORTS_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Phase 7 (CONTRACT §10.1, critique M14): end of the last interval pass, in memory; set also with
   * `REPORTS_ENABLED=false` (the loop keeps ticking for the purge), read by `vijor_reports_last_sweep_timestamp_seconds`.
   */
  get lastSweepAt(): Date | null {
    return this.lastSweep;
  }

  /** One interval pass: purge (once a Panamá day), then the reports (skipped entirely when REPORTS_ENABLED=false). */
  async tick(now = new Date()): Promise<RunResult | null> {
    if (this.ticking) return null;
    this.ticking = true;
    try {
      await this.purge(now);
      const res = await this.run(now, { honourEnabled: true });
      this.lastSweep = new Date();
      await this.settings.recordSweep(this.lastSweep).catch(() => undefined);
      return res;
    } catch (err) {
      this.log.error({ err }, "reports sweep failed");
      return null;
    } finally {
      this.ticking = false;
    }
  }

  async purge(now: Date): Promise<number | null> {
    try {
      const n = await this.accessLog.purgeOnce(now);
      if (n !== null) this.log.info({ deleted: n }, "access log purged");
      return n;
    } catch (err) {
      this.log.error({ err }, "access log purge failed");
      return null;
    }
  }

  /** F6 steps 1–7 as of `now`. */
  async run(now: Date, opts: RunOptions = {}): Promise<RunResult> {
    const due = reportDue(now, this.env.REPORT_SEND_HOUR);
    const out: RunResult = { due: due ? { period: due.period, dueAt: due.dueAt.toISOString(), late: due.late } : null, created: 0, generated: [], failed: [], skipped: [] };
    if (!due) return out;
    if (opts.honourEnabled && !this.env.REPORTS_ENABLED) {
      out.skipped.push({ accountId: opts.accountId ?? null, reason: "reportes_desactivados" });
      return out;
    }
    const scope: Scope = opts.accountId ? { only: opts.accountId.toLowerCase(), excluded: [] } : { excluded: await this.settings.heldAccountIds(this.db), within: this.restrictTo };
    out.created = await this.reports.createDue(due, scope, now, out.skipped);

    // D21: the four data durables must be drained, or the wait is over (then the PDF says "con retraso").
    const lag = await this.currentLag(opts.accountId ? this.lagWaitMs : 0);
    let freshness: Freshness = "ok";
    if (lag !== null && lag > 0) {
      if (now.getTime() < freshnessDeadline(due.dueAt, this.env.REPORT_FRESHNESS_WAIT_MIN).getTime()) {
        out.skipped.push({ accountId: opts.accountId ?? null, reason: "esperando_datos" });
        return out;
      }
      freshness = "con_retraso";
    }

    for (let i = 0; i < this.env.REPORTS_MAX_PER_TICK; i++) {
      const row = await this.reports.claimNext(now, scope);
      if (!row) break;
      const outcome: Outcome = await this.reports.generate(row, now, freshness, { simulateFailure: opts.simulateFailure });
      if (outcome === "generado") out.generated.push(row.id);
      else out.failed.push(row.id);
    }
    return out;
  }

  private async currentLag(waitMs: number): Promise<number | null> {
    let lag = await this.lag.dataLag();
    const until = Date.now() + waitMs;
    while (lag !== null && lag > 0 && Date.now() < until) {
      await sleep(1_000);
      lag = await this.lag.dataLag();
    }
    return lag;
  }
}
