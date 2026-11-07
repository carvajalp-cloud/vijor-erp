import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { desc, eq, like } from "drizzle-orm";

import type { MesaEnv } from "../app.module.js";
import { SecurityService } from "../application/security.service.js";
import { SlaService } from "../application/sla.service.js";
import { type MesaDb, fail, iso } from "../application/support.js";
import { VisitsService } from "../application/visits.service.js";
import * as schema from "../infrastructure/db/index.js";

import {
  type DevEvaluateBody,
  type DevExtraQuoteExpireBody,
  type DevOutboxQuery,
  type DevSecurityEvaluateBody,
  type DevSeedVisitBody,
  type DevWatchBody,
  devEvaluateBody,
  devExtraQuoteExpireBody,
  devOutboxQuery,
  devSecurityEvaluateBody,
  devSeedVisitBody,
  devWatchBody,
  orEmpty,
  uuidParam,
} from "./dto.js";
import type { DevOutboxRow, DevSeedVisitResult, SecurityEvaluation, SlaEvaluation, VisitView, WatchResult } from "./views.js";

/** N23: the only subjects `GET /dev/outbox` returns. */
const OUTBOX_PREFIX = "mesa.";

/**
 * Dev simulators (C8): `@Public()` and refused unless ENV_NAME is dev|test; they call the same
 * application methods as the real paths. `GET /dev/outbox` is admin-only behind the same gate (N23).
 */
@ApiTags("mesa · desarrollo")
@Controller()
export class DevController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(ENV) private readonly env: MesaEnv,
  ) {}

  @Public()
  @Post("dev/tickets/:id/sla/evaluate")
  @HttpCode(200)
  @ApiOperation({ summary: "Evaluate the SLA of a ticket as of `at` (simulated: true)" })
  async evaluate(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(devEvaluateBody)) body: DevEvaluateBody): Promise<SlaEvaluation> {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    const r = await this.db.transaction((tx) => this.sla.evaluate(tx, id, body.at, { simulated: true }));
    if (!r) throw fail.notFound("not_found", "No encontramos ese ticket");
    return this.sla.evaluation(r, body.at);
  }

  @Public()
  @Post("dev/visits/:id/checkin-watch")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the missing check-in watch as of `at` (default: scheduled + grace; simulated)" })
  watch(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(orEmpty(devWatchBody))) body: DevWatchBody): Promise<WatchResult> {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    return this.db.transaction((tx) => this.visits.devWatch(tx, id, body.at));
  }

  @Public()
  @Post("dev/visits/seed")
  @ApiOperation({ summary: "A support visit at the first free slot from now, with an SLA-exempt TEST E2E ticket (N39)" })
  seed(@Body(new ZodValidationPipe(devSeedVisitBody)) body: DevSeedVisitBody): Promise<DevSeedVisitResult> {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    return this.db.transaction((tx) => this.visits.devSeed(tx, body));
  }

  @Public()
  @Post("dev/tickets/:id/security/evaluate")
  @HttpCode(200)
  @ApiOperation({ summary: "A1: evaluate the 72-hour security clock of a ticket as of `at` (simulated: true)" })
  async evaluateSecurity(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(devSecurityEvaluateBody)) body: DevSecurityEvaluateBody,
  ): Promise<SecurityEvaluation> {
    this.devOnly();
    const r = await this.db.transaction((tx) => this.security.evaluate(tx, id, body.at, { simulated: true }));
    if (!r) throw fail.notFound("security_unknown");
    return r;
  }

  @Public()
  @Post("dev/visits/:id/extra-quote/expire")
  @HttpCode(200)
  @ApiOperation({ summary: "A1: run the extra-visit acceptance deadline of a visit as of `at` (default: its deadline)" })
  expireExtraQuote(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(orEmpty(devExtraQuoteExpireBody))) body: DevExtraQuoteExpireBody,
  ): Promise<VisitView> {
    this.devOnly();
    return this.db.transaction((tx) => this.visits.devExpireExtraVisit(tx, id, body.at));
  }

  private devOnly(): void {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw fail.forbidden("dev_only");
  }

  @Roles("admin")
  @Get("dev/outbox")
  @ApiOperation({ summary: "Newest outbox rows of mesa.* subjects (demo and e2e checks)" })
  async outbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: DevOutboxQuery): Promise<DevOutboxRow[]> {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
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
      publishedAt: iso(r.publishedAt),
      payload: (r.envelope as { payload?: Record<string, unknown> } | null)?.payload ?? {},
    }));
  }
}
