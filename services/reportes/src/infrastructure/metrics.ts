import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, ENV, MetricsRegistry } from "@vijor/service-kit";
import { type SQL, sql } from "drizzle-orm";

import { DATA_PRODUCERS, LagService } from "../application/lag.service.js";
import type { RepDb, RepEnv } from "../application/support.js";
import { SweepService } from "../application/sweep.service.js";

/** Accounts whose company starts with this prefix are test data (dev demos leave failed TEST reports on purpose). */
const TEST_PREFIX = "TEST ";

async function scalar(db: Pick<RepDb, "execute">, query: SQL): Promise<number> {
  const res = (await db.execute(query)) as unknown as { rows: { v: unknown }[] };
  const v = Number(res.rows[0]?.v ?? 0);
  return Number.isFinite(v) ? v : 0;
}

/** When no interval pass finished yet, the process start: A9 then fires only if the first pass never ends. */
export function sweepTimestampSeconds(lastSweepAt: Date | null, now = Date.now()): number {
  const at = lastSweepAt ? lastSweepAt.getTime() : now - process.uptime() * 1000;
  return Math.round(at / 1000);
}

/** Summed lag of the readable data durables; throws (metric omitted for that scrape) when none can be read. */
export function sumLag(lag: Record<string, number | null>): number {
  const values = Object.values(lag).filter((v): v is number => v !== null);
  if (values.length === 0) throw new Error("no data durable lag readable");
  return values.reduce((a, v) => a + v, 0);
}

/**
 * Phase 7 (CONTRACT §10.1, critique M14): the report gauges on `GET /metrics`. The sweep timestamp is in memory and
 * advances on every interval pass, also with `REPORTS_ENABLED=false`; counts exclude accounts named `TEST …`.
 */
@Injectable()
export class ReportsMetrics implements OnModuleInit {
  constructor(
    @Inject(MetricsRegistry) private readonly registry: MetricsRegistry,
    @Inject(DB) private readonly db: RepDb,
    @Inject(ENV) private readonly env: RepEnv,
    @Inject(SweepService) private readonly sweep: SweepService,
    @Inject(LagService) private readonly lag: LagService,
  ) {}

  onModuleInit(): void {
    const db = this.db;
    const notTest = sql`not exists (select 1 from account_rm a where a.account_id = r.account_id and a.company like ${`${TEST_PREFIX}%`})`;
    this.registry.register({
      name: "vijor_reports_last_sweep_timestamp_seconds",
      help: "Unix time of the end of the last interval pass of the reports sweep (process start until the first one).",
      type: "gauge",
      collect: () => sweepTimestampSeconds(this.sweep.lastSweepAt),
    });
    this.registry.register({
      name: "vijor_reports_sweep_interval_seconds",
      help: "Interval of the in-process reports sweep in seconds (REPORTS_SWEEP_MS / 1000).",
      type: "gauge",
      collect: () => this.env.REPORTS_SWEEP_MS / 1000,
    });
    this.registry.register({
      name: "vijor_reports_enabled",
      help: "1 when REPORTS_ENABLED is true (monthly reports are generated), 0 otherwise.",
      type: "gauge",
      collect: () => (this.env.REPORTS_ENABLED ? 1 : 0),
    });
    this.registry.register({
      name: "vijor_reports_failed",
      help: "Monthly reports in status fallido (TEST accounts excluded).",
      type: "gauge",
      collect: () => scalar(db, sql`select count(*)::int as v from monthly_reports r where r.status = 'fallido' and ${notTest}`),
    });
    this.registry.register({
      name: "vijor_reports_pending",
      help: "Monthly reports waiting to be generated (pendiente or reintento; TEST accounts excluded).",
      type: "gauge",
      collect: () => scalar(db, sql`select count(*)::int as v from monthly_reports r where r.status in ('pendiente', 'reintento') and ${notTest}`),
    });
    this.registry.register({
      name: "vijor_reports_event_lag",
      help: "Events not yet processed by reportes' data durables (clientes, mesa, integraciones, facturacion).",
      type: "gauge",
      collect: async () => sumLag(await this.lag.lag(DATA_PRODUCERS)),
    });
  }
}
