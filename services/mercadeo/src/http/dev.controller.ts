import { Body, Controller, Get, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { and, desc, eq, gte, like } from "drizzle-orm";

import { ConsentService } from "../application/consent.service.js";
import { type MerDb, type MerEnv, assertDev } from "../application/support.js";
import { SweepService } from "../application/sweep.service.js";
import * as schema from "../infrastructure/db/index.js";

import { type DevOutboxQuery, type DevRunBody, type FixtureBody, devOutboxQuery, devRunBody, fixtureBody, orEmpty } from "./dto.js";

const OUTBOX_PREFIX = "mercadeo.";

/**
 * Dev simulators (`@Public()`, 403 `dev_only` unless ENV_NAME is dev|test). `/dev/marketing/run` is the sweep's
 * `run` for a simulated `at` (the same method as the interval).
 */
@ApiTags("mercadeo · desarrollo")
@Controller("dev")
export class DevController {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
    @Inject(SweepService) private readonly sweep: SweepService,
    @Inject(ConsentService) private readonly consent: ConsentService,
  ) {}

  @Public()
  @Post("marketing/run")
  @HttpCode(200)
  @ApiOperation({ summary: "One sweep pass as of `at` (default now): due enrolments, then campaigns" })
  run(@Body(new ZodValidationPipe(orEmpty(devRunBody))) body: DevRunBody) {
    assertDev(this.env);
    return this.sweep.run(body.at ? new Date(body.at) : new Date());
  }

  @Public()
  @Post("fixtures/contact-point")
  @HttpCode(200)
  @ApiOperation({ summary: "A contact point without a lead → { id, token } (portal e2e)" })
  fixture(@Body(new ZodValidationPipe(fixtureBody)) body: FixtureBody) {
    assertDev(this.env);
    return this.consent.fixture(body.channel, body.address);
  }

  @Roles("admin")
  @Get("outbox")
  @ApiOperation({ summary: "Newest outbox rows of mercadeo.* subjects (demo checks)" })
  async outbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: DevOutboxQuery) {
    assertDev(this.env);
    if (q.subject && !q.subject.startsWith(OUTBOX_PREFIX)) return [];
    const conds = [q.subject ? eq(schema.outbox.subject, q.subject) : like(schema.outbox.subject, `${OUTBOX_PREFIX}%`)];
    if (q.since) conds.push(gte(schema.outbox.occurredAt, new Date(q.since)));
    const rows = await this.db
      .select()
      .from(schema.outbox)
      .where(and(...conds))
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
