import { Body, Controller, Get, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { desc, eq, like } from "drizzle-orm";

import { ReportsService } from "../application/reports.service.js";
import { SettingsService } from "../application/settings.service.js";
import { type RepDb, type RepEnv, assertDev } from "../application/support.js";
import { SweepService } from "../application/sweep.service.js";
import * as schema from "../infrastructure/db/index.js";

import { type DevHoldBody, type DevOutboxQuery, type DevRunBody, type PreviewQuery, devHoldBody, devOutboxQuery, devRunBody, previewQuery } from "./dto.js";

const OUTBOX_PREFIX = "reportes.";

/**
 * Dev simulators (`@Public()`, 403 `dev_only` unless ENV_NAME is dev|test). They call the same application methods as
 * the real paths: `/dev/reports/run` is the sweep's `run` for a simulated `at`.
 */
@ApiTags("reportes · desarrollo")
@Controller("dev")
export class DevController {
  constructor(
    @Inject(DB) private readonly db: RepDb,
    @Inject(ENV) private readonly env: RepEnv,
    @Inject(SweepService) private readonly sweep: SweepService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  @Public()
  @Post("reports/run")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the sweep as of `at` (with accountId: that account only, holds and REPORTS_ENABLED ignored)" })
  run(@Body(new ZodValidationPipe(devRunBody)) body: DevRunBody) {
    assertDev(this.env);
    return this.sweep.run(new Date(body.at), { accountId: body.accountId, simulateFailure: body.simulateFailure === true, honourEnabled: false });
  }

  @Public()
  @Post("reports/hold")
  @HttpCode(200)
  @ApiOperation({ summary: "Keep the interval sweep off an account or a company prefix (D29)" })
  async hold(@Body(new ZodValidationPipe(devHoldBody)) body: DevHoldBody) {
    assertDev(this.env);
    return { holds: await this.db.transaction((tx) => this.settings.setHold(tx, { on: true, accountId: body.accountId, prefix: body.prefix })) };
  }

  @Public()
  @Post("reports/release")
  @HttpCode(200)
  @ApiOperation({ summary: "Remove a hold" })
  async release(@Body(new ZodValidationPipe(devHoldBody)) body: DevHoldBody) {
    assertDev(this.env);
    return { holds: await this.db.transaction((tx) => this.settings.setHold(tx, { on: false, accountId: body.accountId, prefix: body.prefix })) };
  }

  @Public()
  @Get("reports/preview")
  @ApiOperation({ summary: "The report model of an account and period computed now (nothing stored)" })
  preview(@Query(new ZodValidationPipe(previewQuery)) q: PreviewQuery) {
    assertDev(this.env);
    return this.reports.preview(q.accountId.toLowerCase(), q.period);
  }

  @Roles("admin")
  @Get("outbox")
  @ApiOperation({ summary: "Newest outbox rows of reportes.* subjects (demo checks)" })
  async outbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: DevOutboxQuery) {
    assertDev(this.env);
    if (q.subject && !q.subject.startsWith(OUTBOX_PREFIX)) return [];
    const rows = await this.db
      .select()
      .from(schema.outbox)
      .where(q.subject ? eq(schema.outbox.subject, q.subject) : like(schema.outbox.subject, `${OUTBOX_PREFIX}%`))
      .orderBy(desc(schema.outbox.occurredAt))
      .limit(q.limit);
    return rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      occurredAt: r.occurredAt.toISOString(),
      correlationId: r.correlationId,
      publishedAt: r.publishedAt?.toISOString() ?? null,
      payload: (r.envelope as { payload: unknown }).payload,
    }));
  }
}
