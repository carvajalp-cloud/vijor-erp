import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { desc, eq, like } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { FixturesService } from "../application/fixtures.service.js";
import { PaymentsService } from "../application/payments.service.js";
import { SettingsService } from "../application/settings.service.js";
import { SlaService } from "../application/sla.service.js";
import { type FactDb, type FacturacionEnv, assertBillingEnabled, assertDev, fail } from "../application/support.js";
import { SweepService } from "../application/sweep.service.js";
import * as schema from "../infrastructure/db/index.js";
import { simulatorsAllowed } from "../infrastructure/payments/index.js";

import {
  type DevCompleteBody,
  type DevFixturesBody,
  type DevHoldBody,
  type DevOutboxQuery,
  type DevRunBody,
  type DevSlaBody,
  devCompleteBody,
  devFixturesBody,
  devHoldBody,
  devOutboxQuery,
  devRunBody,
  devSlaBody,
  orEmpty,
} from "./dto.js";

const OUTBOX_PREFIX = "facturacion.";

/**
 * Dev simulators (`@Public()`, 403 `dev_only` unless ENV_NAME is dev|test; payment simulators also 403 `modo_real`
 * with PAYMENTS_MODE=real). They call the same application methods as the real paths.
 */
@ApiTags("facturacion · desarrollo")
@Controller("dev")
export class DevController {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(SweepService) private readonly sweep: SweepService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(FixturesService) private readonly fixtures: FixturesService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(SlaService) private readonly sla: SlaService,
  ) {}

  @Public()
  @Post("billing/run")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the sweep as of `at` for one account (held accounts included)" })
  run(@Body(new ZodValidationPipe(orEmpty(devRunBody))) body: DevRunBody) {
    assertDev(this.env);
    assertBillingEnabled(this.env);
    return this.sweep.run(body.at ? new Date(body.at) : new Date(), { accountId: body.accountId });
  }

  @Public()
  @Post("billing/hold")
  @HttpCode(200)
  @ApiOperation({ summary: "Keep the interval sweep and /jobs/billing/run off an account or a company prefix (§17 H1b)" })
  hold(@Body(new ZodValidationPipe(devHoldBody)) body: DevHoldBody) {
    assertDev(this.env);
    return this.db.transaction((tx) => this.settings.setHold(tx, body));
  }

  @Public()
  @Post("fixtures/billing")
  @ApiOperation({ summary: "A held TEST account (new, or `accountId`) with the S1 subscription, an emitted simulated invoice and an open setup (§17 M13, Phase 5 §5.3)" })
  fixture(@Body(new ZodValidationPipe(devFixturesBody)) body: DevFixturesBody) {
    assertDev(this.env);
    assertBillingEnabled(this.env);
    return this.fixtures.billing(body.company, new Date(), body.accountId);
  }

  @Public()
  @Post("pagos/sessions/:sessionId/complete")
  @HttpCode(200)
  @ApiOperation({ summary: "Complete a simulated provider session (setup or payment), optionally as of `at` (§17 H2)" })
  complete(@Param("sessionId") sessionId: string, @Body(new ZodValidationPipe(devCompleteBody)) body: DevCompleteBody) {
    const gate = simulatorsAllowed(this.env);
    if (gate !== "ok") throw fail.forbidden(gate);
    return this.payments.completeSimulatedSession(sessionId, { outcome: body.outcome, behaviour: body.behaviour, at: body.at ? new Date(body.at) : undefined });
  }

  @Public()
  @Post("sla-breaches")
  @ApiOperation({ summary: "Record a NON-simulated mesa.sla.incumplido (the demo's only way to a credited breach)" })
  breach(@Body(new ZodValidationPipe(devSlaBody)) body: DevSlaBody) {
    assertDev(this.env);
    const meta = { correlationId: uuidv7(), causationId: uuidv7(), occurredAt: new Date().toISOString() };
    return this.db.transaction((tx) => this.sla.recordBreach(tx, body, meta, { ignoreCutover: true }));
  }

  @Roles("admin")
  @Get("outbox")
  @ApiOperation({ summary: "Newest outbox rows of facturacion.* subjects (demo and e2e checks)" })
  async outbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: DevOutboxQuery) {
    assertDev(this.env);
    if (q.subject && !q.subject.startsWith(OUTBOX_PREFIX)) return [];
    const rows = await this.db
      .select()
      .from(schema.outbox)
      .where(q.subject ? eq(schema.outbox.subject, q.subject) : like(schema.outbox.subject, `${OUTBOX_PREFIX}%`))
      .orderBy(desc(schema.outbox.occurredAt))
      .limit(q.limit);
    return rows.map((r) => ({ id: r.id, subject: r.subject, occurredAt: r.occurredAt.toISOString(), correlationId: r.correlationId, publishedAt: r.publishedAt?.toISOString() ?? null, payload: (r.envelope as { payload: unknown }).payload }));
  }
}
