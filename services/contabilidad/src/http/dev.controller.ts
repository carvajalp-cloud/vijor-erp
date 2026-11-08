import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Roles } from "@vijor/service-kit";
import { desc, eq, inArray } from "drizzle-orm";

import { type ContaDb, type ContaEnv, assertDev } from "../application/support.js";
import * as schema from "../infrastructure/db/index.js";

import { type DevOutboxQuery, SpanishZodPipe, devOutboxQuery } from "./dto.js";

/** §5.1: the three contabilidad subjects (Phase-3 `GET /dev/outbox` pattern). */
export const DEV_OUTBOX_SUBJECTS = ["contabilidad.asiento.pendiente.v1", "contabilidad.periodo.cerrado.v1", "contabilidad.periodo.reabierto.v1"] as const;

/** Dev-only reads (403 `dev_only` unless ENV_NAME is dev|test). */
@ApiTags("contabilidad · desarrollo")
@Controller("dev")
export class DevController {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
  ) {}

  @Roles("admin")
  @Get("outbox")
  @ApiOperation({ summary: "Newest outbox rows of the contabilidad subjects (demo checks)" })
  async outbox(@Query(new SpanishZodPipe(devOutboxQuery)) q: DevOutboxQuery) {
    assertDev(this.env);
    const allowed: readonly string[] = DEV_OUTBOX_SUBJECTS;
    if (q.subject && !allowed.includes(q.subject)) return [];
    const rows = await this.db
      .select()
      .from(schema.outbox)
      .where(q.subject ? eq(schema.outbox.subject, q.subject) : inArray(schema.outbox.subject, [...DEV_OUTBOX_SUBJECTS]))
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
