import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { DB, ENV, JobsService, LOGGER, type Logger } from "@vijor/service-kit";

import type { MesaEnv } from "../app.module.js";
import { ClaimsService } from "../application/claims.service.js";
import { MaintenanceService } from "../application/maintenance.service.js";
import { PreventiveService } from "../application/preventive.service.js";
import { SlaService } from "../application/sla.service.js";
import type { MesaDb } from "../application/support.js";
import { VisitFormService } from "../application/visit-form.service.js";
import { VisitsService } from "../application/visits.service.js";
import { quotaPeriod } from "../domain/quota.js";

const SWEEP_EVERY_MS = 60_000;
const MAINTENANCE_EVERY_MS = 3_600_000;

/**
 * Jobs of mesa (CONTRACT §7.1). `onModuleInit` only defines the BullMQ handlers (never awaited
 * calls). Outside tests, `onApplicationBootstrap` starts the in-process loops (60-s sweep, hourly
 * maintenance; `unref`, N6) and runs the boot sweep and re-scheduling without blocking the boot.
 * Every handler opens its own transaction and re-reads state under `FOR UPDATE`, so a job that runs
 * twice, late or never changes nothing: the sweep decides.
 */
@Injectable()
export class MesaJobs implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private sweepTimer: NodeJS.Timeout | undefined;
  private maintenanceTimer: NodeJS.Timeout | undefined;
  private formTimer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(PreventiveService) private readonly preventive: PreventiveService,
    @Inject(MaintenanceService) private readonly maintenance: MaintenanceService,
    @Inject(ClaimsService) private readonly claims: ClaimsService,
    @Inject(VisitFormService) private readonly forms: VisitFormService,
    @Inject(ENV) private readonly env: MesaEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  onModuleInit(): void {
    this.jobs.define<{ ticketId: string }>("sla-check", async (d) => {
      await this.db.transaction((tx) => this.sla.evaluate(tx, d.ticketId, new Date()));
    });
    this.jobs.define<{ visitId: string }>("checkin-watch", async (d) => {
      try {
        await this.db.transaction((tx) => this.visits.watch(tx, d.visitId, new Date()));
      } catch (err) {
        // A visit removed meanwhile: nothing to watch (the sweep covers every other case).
        this.log.warn({ err, visitId: d.visitId }, "check-in watch job skipped");
      }
    });
    this.jobs.define("preventive-visits-monthly", async () => {
      const now = new Date();
      await this.preventive.run(quotaPeriod(now), now);
    });
    // A2: the customer-claim watch (idempotent: each stage once, the 60-s sweep runs the same method)
    this.jobs.define("claims-watch", async () => {
      await this.claims.watchDue(new Date());
    });
  }

  onApplicationBootstrap(): void {
    if (this.env.ENV_NAME === "test") return;
    this.sweepTimer = setInterval(() => void this.maintenance.tick(), SWEEP_EVERY_MS);
    this.sweepTimer.unref();
    this.maintenanceTimer = setInterval(() => void this.maintenance.hourly(), MAINTENANCE_EVERY_MS);
    this.maintenanceTimer.unref();
    // O4: service forms of finished visits (20 s: the customer gets it while the technician is still there)
    this.formTimer = setInterval(() => void this.forms.sweep().catch((err: unknown) => this.log.error({ err }, "service form sweep failed")), 20_000);
    this.formTimer.unref();
    void this.maintenance.boot().catch((err: unknown) => this.log.error({ err }, "boot maintenance failed"));
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);
    if (this.formTimer) clearInterval(this.formTimer);
  }
}
