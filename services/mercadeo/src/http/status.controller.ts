import { Controller, Get, Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public } from "@vijor/service-kit";
import { and, eq, inArray, sql } from "drizzle-orm";

import { LagService } from "../application/lag.service.js";
import { SettingsService } from "../application/settings.service.js";
import type { MerDb, MerEnv } from "../application/support.js";
import { SEND_WINDOW_LABEL } from "../domain/texts.js";
import * as schema from "../infrastructure/db/index.js";

/** `GET /status` (public, §5.2): switches, cutover, send window, counts and the lag of the four durables. */
@ApiTags("mercadeo")
@Controller()
export class StatusController {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(LagService) private readonly lag: LagService,
  ) {}

  @Public()
  @Get("status")
  @ApiOperation({ summary: "Marketing switches, enrolment cutover, send window, active sequences, running campaigns and event lag" })
  async status() {
    const [since, lag, seq, camp] = await Promise.all([
      this.settings.eventsSince(),
      this.lag.lag(),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.sequences)
        .where(and(eq(schema.sequences.tenantId, this.env.TENANT_ID), eq(schema.sequences.active, true))),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.campaigns)
        .where(and(eq(schema.campaigns.tenantId, this.env.TENANT_ID), inArray(schema.campaigns.status, ["programada", "enviando"]))),
    ]);
    return {
      envName: this.env.ENV_NAME,
      marketingEnabled: this.env.MARKETING_ENABLED,
      waTemplatesRequired: this.env.MARKETING_WA_TEMPLATES_REQUIRED,
      eventsSince: since.toISOString(),
      sendWindow: SEND_WINDOW_LABEL,
      activeSequences: seq[0]?.n ?? 0,
      campaignsRunning: camp[0]?.n ?? 0,
      lag,
    };
  }
}
