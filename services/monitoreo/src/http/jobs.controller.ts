import { BadGatewayException, Body, Controller, HttpCode, Inject, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Roles, ZodValidationPipe } from "@vijor/service-kit";

import { BackupsService } from "../application/backups.service.js";
import { DevicesService } from "../application/device-count.service.js";
import { LinksService } from "../application/links.service.js";
import { RmmIngestService, type RmmSyncResult } from "../application/rmm-ingest.service.js";
import { previousPeriod } from "../domain/time.js";
import { RmmApiError } from "../infrastructure/rmm.client.js";

import { type DeviceCountBody, deviceCountBody, orEmpty, probeBody } from "./dto.js";

/** Manual runs of the scheduled work (CONTRACT §4.4, §7). Action POSTs answer 200 (C9). */
@ApiTags("monitoreo · jobs")
@ApiBearerAuth()
@Controller("jobs")
export class JobsController {
  constructor(
    @Inject(DevicesService) private readonly devices: DevicesService,
    @Inject(BackupsService) private readonly backups: BackupsService,
    @Inject(LinksService) private readonly links: LinksService,
    @Inject(RmmIngestService) private readonly ingest: RmmIngestService,
  ) {}

  @Roles("admin")
  @Post("device-count")
  @HttpCode(200)
  @ApiOperation({
    summary: "Count billable devices for a period (default: previous Panamá month); accountIds narrows the run",
  })
  deviceCount(@Body(new ZodValidationPipe(orEmpty(deviceCountBody))) body: DeviceCountBody) {
    const now = new Date();
    return this.devices.count(
      body.period ?? previousPeriod(now),
      body.accountIds ? { accountIds: body.accountIds } : {},
      now,
    );
  }

  @Roles("admin")
  @Post("backup-check")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the backup check now (manual runs always run)" })
  backupCheck() {
    return this.backups.check({ manual: true });
  }

  @Roles("admin")
  @Post("link-probe")
  @HttpCode(200)
  @ApiOperation({ summary: "Run one probe pass now (one monitor when monitorId is given)" })
  linkProbe(@Body(new ZodValidationPipe(orEmpty(probeBody))) body: { monitorId?: string | undefined }) {
    return this.links.probePass(body.monitorId ? { monitorId: body.monitorId } : {});
  }

  @Roles("admin")
  @Post("rmm-sync")
  @HttpCode(200)
  @ApiOperation({
    summary: "Reconcile agents, backups and alerts with Tactical RMM (simulated mode answers zeros)",
  })
  async rmmSync(): Promise<RmmSyncResult> {
    try {
      return await this.ingest.sync();
    } catch (err) {
      // the message already names Tactical RMM and is Spanish (tactical-rmm.client.ts)
      if (err instanceof RmmApiError) throw new BadGatewayException(err.message);
      throw err;
    }
  }
}
