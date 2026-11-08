import { Controller, Get, Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ENV, PdfService, Public, StorageService } from "@vijor/service-kit";

import { LagService } from "../application/lag.service.js";
import { ReportsService } from "../application/reports.service.js";
import { SettingsService } from "../application/settings.service.js";
import type { RepEnv } from "../application/support.js";
import { reportDue } from "../domain/schedule.js";
import { fromPanama, panamaParts, periodOf, previousPeriod } from "../domain/time.js";

/** The next day-1 send instant after `now` and the period it reports (§5.5 `nextDue`). Pure. */
export function nextDue(now: Date, sendHour: number): { period: string; dueAt: string } {
  const p = panamaParts(now);
  if (!reportDue(now, sendHour)) return { period: previousPeriod(periodOf(now)), dueAt: fromPanama(p.year, p.month, 1, sendHour).toISOString() };
  const year = p.month === 12 ? p.year + 1 : p.year;
  const month = p.month === 12 ? 1 : p.month + 1;
  return { period: periodOf(now), dueAt: fromPanama(year, month, 1, sendHour).toISOString() };
}

/**
 * `GET /status` (public, like the other services): what the ERP lock (`reportLock`) and the demo read. `lag` =
 * num_pending + num_ack_pending of the five durables; `oldestEventAt` = first message time of each producer stream
 * (§19 M1: data older than that is not in the reports).
 */
@ApiTags("reportes")
@Controller()
export class StatusController {
  constructor(
    @Inject(ENV) private readonly env: RepEnv,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(LagService) private readonly lag: LagService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(PdfService) private readonly pdf: PdfService,
  ) {}

  @Public()
  @Get("status")
  @ApiOperation({ summary: "Reports switch, schedule, queue, storage, Gotenberg and event lag" })
  async status() {
    const now = new Date();
    const [counts, lastSweepAt, storageOk, gotenbergOk, lag, oldestEventAt] = await Promise.all([
      this.reports.counts(),
      this.settings.lastSweepAt(),
      this.storage.ping("reportes"),
      this.pdf.ping(),
      this.lag.lag(),
      this.lag.oldestEventAt(),
    ]);
    return {
      envName: this.env.ENV_NAME,
      reportsEnabled: this.env.REPORTS_ENABLED,
      sendHour: this.env.REPORT_SEND_HOUR,
      lastSweepAt,
      nextDue: nextDue(now, this.env.REPORT_SEND_HOUR),
      pending: counts.pending,
      failed: counts.failed,
      storageOk,
      gotenbergOk,
      lag,
      oldestEventAt,
    };
  }
}
