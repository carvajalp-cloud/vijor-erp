import { Inject, Injectable } from "@nestjs/common";
import { ENV, JobsService } from "@vijor/service-kit";

import type { MonitoreoStatus } from "../http/views.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";
import { RMM_CLIENT, type RmmClient } from "../infrastructure/rmm.client.js";

import { LinksService } from "./links.service.js";
import { ReadModelService } from "./read-model.service.js";
import { RmmIngestService } from "./rmm-ingest.service.js";

/**
 * `GET /status` (CONTRACT §4.4): adapter mode, dev tools, jobs, the probe control state (N20) and the internet sites
 * of active customers that have no active link monitor (N21: in staging/prod `internet_lo_resolvemos` goes ON only
 * when that list is empty).
 */
@Injectable()
export class StatusService {
  constructor(
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(RMM_CLIENT) private readonly rmm: RmmClient,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(RmmIngestService) private readonly ingest: RmmIngestService,
  ) {}

  async status(now = new Date()): Promise<MonitoreoStatus> {
    const devEnv = this.env.ENV_NAME === "dev" || this.env.ENV_NAME === "test";
    const [control, activeMonitors, unmonitoredInternetSites, rmmSyncError] = await Promise.all([
      this.links.controlRecord(),
      this.links.activeMonitors(),
      this.readModel.unmonitoredInternetSites(now),
      this.rmm.mode === "real" ? this.ingest.syncError() : Promise.resolve(null),
    ]);
    return {
      mode: this.rmm.mode,
      envName: this.env.ENV_NAME,
      devTools: devEnv && this.env.RMM_MODE !== "real",
      jobsEnabled: this.jobs.enabled,
      controlTarget: this.env.LINK_CONTROL_TARGET,
      lastProbeRunAt: control.lastRunAt,
      lastProbeControlOk: control.lastOk,
      controlBlindSince: control.blindSince,
      activeMonitors,
      creditClaimThresholdMin: this.env.LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN,
      unmonitoredInternetSites,
      rmmSyncError,
    };
  }
}
