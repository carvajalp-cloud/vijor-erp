import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { ENV, JobsService, LOGGER, type Logger } from "@vijor/service-kit";

import { BackupsService } from "../application/backups.service.js";
import { DevicesService } from "../application/device-count.service.js";
import { LinksService } from "../application/links.service.js";
import { RmmIngestService } from "../application/rmm-ingest.service.js";
import { previousPeriod, toPanama } from "../domain/time.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";
import { safely } from "../infrastructure/jobs.js";
import { RMM_CLIENT, type RmmClient } from "../infrastructure/rmm.client.js";

const HOUR_MS = 60 * 60 * 1000;
const RMM_SYNC_MS = 10 * 60 * 1000;
/** The daily backup check runs at 07:00 Panamá (cron `0 12 * * *`); the catch-up only after that hour. */
const BACKUP_HOUR_PANAMA = 7;

/**
 * monitoreo scheduled work (CONTRACT §7): BullMQ crons `device-count-monthly` (`0 11 1 * *` = 06:00 Panamá, day 1)
 * and `backup-check-daily` (`0 12 * * *` = 07:00 Panamá), never awaited (C6, `safely`), plus in-process loops that
 * decide without Redis (N6): the probe pass every LINK_PROBE_INTERVAL_SEC, the hourly maintenance (device-count and
 * backup catch-ups, scheduler re-registration; also once at boot) and, in real mode only, `rmm-sync` every 10 min.
 * Timers are `unref()`'d, cleared on shutdown and never started when ENV_NAME=test.
 */
@Injectable()
export class MonitoreoJobs implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly running = new Set<string>();

  constructor(
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(RMM_CLIENT) private readonly rmm: RmmClient,
    @Inject(DevicesService) private readonly devices: DevicesService,
    @Inject(BackupsService) private readonly backups: BackupsService,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(RmmIngestService) private readonly ingest: RmmIngestService,
  ) {}

  onModuleInit(): void {
    this.jobs.define("device-count-monthly", async () => {
      const now = new Date();
      await this.devices.count(previousPeriod(now), {}, now);
    });
    this.jobs.define("backup-check-daily", async () => {
      const r = await this.backups.check({ manual: false });
      if (r.skipped) this.log.info({ skipped: r.skipped }, "backup-check-daily skipped");
    });
  }

  onApplicationBootstrap(): void {
    if (this.env.ENV_NAME === "test") return;
    this.registerSchedulers();
    this.every("link-probe", this.env.LINK_PROBE_INTERVAL_SEC * 1000, async () => {
      await this.links.probePass();
    });
    this.every("maintenance", HOUR_MS, () => this.maintenance());
    this.runOnce("maintenance", () => this.maintenance());
    if (this.rmm.mode === "real") {
      this.every("rmm-sync", RMM_SYNC_MS, async () => {
        await this.ingest.sync();
      });
      this.runOnce("rmm-sync", async () => {
        await this.ingest.sync();
      });
    }
    this.log.info(
      {
        probeEverySec: this.env.LINK_PROBE_INTERVAL_SEC,
        rmmMode: this.rmm.mode,
        jobsEnabled: this.jobs.enabled,
      },
      "monitoreo loops started",
    );
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers.length = 0;
  }

  /** Hourly + at boot: catch-ups that make Redis optional, and the cron registration again (idempotent). */
  async maintenance(now = new Date()): Promise<void> {
    const counts = await this.devices.catchUp(now);
    if (counts.accounts.length > 0)
      this.log.info({ period: counts.period, accounts: counts.accounts.length }, "device-count catch-up");
    if (toPanama(now).hour >= BACKUP_HOUR_PANAMA) {
      const r = await this.backups.check({ manual: false }, now);
      if (!r.skipped)
        this.log.info(
          { checkId: r.checkId, checked: r.checked, failing: r.failing },
          "backup-check catch-up ran",
        );
    }
    this.registerSchedulers();
  }

  private registerSchedulers(): void {
    safely(this.log, "device-count-monthly", () => this.jobs.every("device-count-monthly", "0 11 1 * *"));
    safely(this.log, "backup-check-daily", () => this.jobs.every("backup-check-daily", "0 12 * * *"));
  }

  private every(name: string, ms: number, task: () => Promise<void>): void {
    const timer = setInterval(() => this.runOnce(name, task), ms);
    timer.unref();
    this.timers.push(timer);
  }

  /** One run at a time per loop; a failure is logged and the next tick tries again. */
  private runOnce(name: string, task: () => Promise<void>): void {
    if (this.running.has(name)) return;
    this.running.add(name);
    void task()
      .catch((err: unknown) => this.log.error({ err, loop: name }, "monitoreo loop failed"))
      .finally(() => this.running.delete(name));
  }
}
