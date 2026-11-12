import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import { type ControlsSource, type ControlsView, controlsView, normalizeControls } from "../domain/controls.js";
import type { ControlsReport } from "../domain/webhook.js";
import * as schema from "../infrastructure/db/index.js";
import type { IntegracionesEnv } from "../infrastructure/env.js";
import { NETOPS_CLIENT, type NetopsClient } from "../infrastructure/netops.client.js";

import type { ApplyOutcome, IntegracionesDb, IntegracionesTx, Reader } from "./support.js";

export const STATUS_ROW_ID = "netops";

/**
 * The controls NetOps reports (CONTRACT §3.4, §6.6, D11): one row replaced by the webhook `monitoring.status`, the
 * real-mode poll or the dev simulator; `GET /controls` is what the ERP content-flag locks read.
 */
@Injectable()
export class ControlsService {
  constructor(
    @Inject(DB) private readonly db: IntegracionesDb,
    @Inject(ENV) private readonly env: IntegracionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(NETOPS_CLIENT) private readonly client: NetopsClient,
  ) {}

  async store(tx: IntegracionesTx | IntegracionesDb, report: ControlsReport, source: ControlsSource, now: Date): Promise<ApplyOutcome> {
    const values = {
      source,
      controls: normalizeControls(report.controls ?? [], source),
      sources: report.sources,
      unmonitoredSiteIds: report.unmonitoredSites,
      reportedAt: report.reportedAt ? new Date(report.reportedAt) : now,
      updatedAt: now,
      updatedBy: source,
    };
    await tx
      .insert(schema.netopsStatus)
      .values({ id: STATUS_ROW_ID, ...values, createdBy: source })
      .onConflictDoUpdate({ target: schema.netopsStatus.id, set: values });
    return { status: "procesado", outcome: "controles_actualizados" };
  }

  async row(r: Reader = this.db) {
    const [row] = await r.select().from(schema.netopsStatus).where(eq(schema.netopsStatus.id, STATUS_ROW_ID));
    return row;
  }

  async view(now = new Date()): Promise<ControlsView> {
    const row = await this.row();
    return controlsView(row ?? null, { mode: this.env.NETOPS_MODE, envName: this.env.ENV_NAME, now, staleHours: this.env.NETOPS_CONTROLS_STALE_HOURS });
  }

  /** Controls loop pass (real mode only): a failing poll changes nothing — staleness closes the locks after 24 h. */
  async pollPass(now = new Date()): Promise<{ polled: boolean; error?: string }> {
    if (this.client.mode !== "real") return { polled: false };
    const r = await this.client.getControls();
    if (!r.ok) {
      this.log.warn({ error: r.error }, "netops: sondeo de controles falló");
      return { polled: false, error: r.error };
    }
    await this.store(this.db, r.report, "poll", now);
    return { polled: true };
  }
}
