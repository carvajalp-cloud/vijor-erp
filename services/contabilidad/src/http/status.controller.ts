import { Controller, Get, Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, ENV, Public } from "@vijor/service-kit";
import { and, eq, sql } from "drizzle-orm";

import { ChartService } from "../application/chart.service.js";
import { LagService } from "../application/lag.service.js";
import { PeriodsService } from "../application/periods.service.js";
import { ReportsService } from "../application/reports.service.js";
import type { ContaDb, ContaEnv } from "../application/support.js";
import * as schema from "../infrastructure/db/index.js";

/**
 * `GET /status` (public, like reportes): what the ERP, the demo and the gate read. `lag` = num_pending + num_ack_pending
 * of `contabilidad-on-facturacion` and `contabilidad-on-clientes` (null when unreadable).
 */
@ApiTags("contabilidad")
@Controller()
export class StatusController {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(ChartService) private readonly chart: ChartService,
    @Inject(PeriodsService) private readonly periods: PeriodsService,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(LagService) private readonly lag: LagService,
  ) {}

  @Public()
  @Get("status")
  @ApiOperation({ summary: "Chart, unmapped roles, pending documents, periods and event lag" })
  async status() {
    const [chartAccounts, unmappedRoles, pending, list, lag, oldestSourceAt] = await Promise.all([
      this.chart.count(),
      this.chart.unmappedRoles(),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.sourceDocuments)
        .where(and(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID), eq(schema.sourceDocuments.status, "pendiente"))),
      this.periods.list(),
      this.lag.lag(),
      this.reports.oldestSourceAt(),
    ]);
    const closed = list.filter((p) => p.status === "cerrado").map((p) => p.period).sort();
    return {
      envName: this.env.ENV_NAME,
      chartAccounts,
      unmappedRoles,
      pendingDocuments: pending[0]?.n ?? 0,
      openPeriods: list.filter((p) => p.status === "abierto").map((p) => p.period).sort(),
      ...(closed.length > 0 ? { lastClosedPeriod: closed[closed.length - 1] } : {}),
      lag: { facturacion: lag.facturacion, clientes: lag.clientes },
      ...(oldestSourceAt ? { oldestSourceAt } : {}),
      itbmsRate: this.env.ITBMS_RATE,
    };
  }
}
