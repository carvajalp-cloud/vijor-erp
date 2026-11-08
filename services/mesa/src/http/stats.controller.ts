import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CustomerData, DB, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { KpiService } from "../application/kpi.service.js";
import type { MesaDb } from "../application/support.js";

import { type KpiQuery, type SlaBreachesQuery, kpiQuery, slaBreachesQuery } from "./dto.js";
import type { KpiReport, SlaBreachView } from "./views.js";

/** A1 (D31, §5.5): KPI data capture and the breach record. Read-only; R2 = admin, coordinador. */
@ApiTags("mesa · indicadores")
@ApiBearerAuth()
@Controller()
export class StatsController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(KpiService) private readonly kpi: KpiService,
  ) {}

  @Roles("admin", "coordinador")
  @Get("stats/kpis")
  @ApiOperation({ summary: "KPIs of a Panamá month (default: the previous one); a closed month with a snapshot answers source=snapshot" })
  kpis(@Query(new ZodValidationPipe(kpiQuery)) q: KpiQuery): Promise<KpiReport> {
    const now = new Date();
    return this.db.transaction((tx) => this.kpi.report(tx, q.period, now, { includeSimulated: q.includeSimulated, includeTest: q.includeTest }));
  }

  @Roles("admin", "coordinador")
  @Get("sla-breaches")
  @CustomerData({ resource: "sla", account: "query:accountId" }) // Phase 5: recorded only when filtered by account
  @ApiOperation({ summary: "Recorded SLA breaches (default: the last 90 days, newest first, at most 500); simulated ones only on request" })
  breaches(@Query(new ZodValidationPipe(slaBreachesQuery)) q: SlaBreachesQuery): Promise<SlaBreachView[]> {
    const now = new Date();
    return this.db.transaction((tx) => this.kpi.breaches(tx, q, now));
  }
}
