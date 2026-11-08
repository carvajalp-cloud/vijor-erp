import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, MetricsRegistry } from "@vijor/service-kit";
import { type SQL, sql } from "drizzle-orm";

import { MaintenanceService } from "../application/maintenance.service.js";
import type { MesaDb } from "../application/support.js";

/** The in-process SLA sweep runs every 60 s (`MesaJobs`, CONTRACT §10.1). */
export const MESA_SWEEP_INTERVAL_SECONDS = 60;
/** Accounts whose company starts with this prefix are test data (same prefix as `KpiService`). */
const TEST_PREFIX = "TEST ";

type Row = Record<string, unknown>;

async function rows(db: Pick<MesaDb, "execute">, query: SQL): Promise<Row[]> {
  const res = (await db.execute(query)) as unknown as { rows: Row[] };
  return res.rows;
}

async function scalar(db: Pick<MesaDb, "execute">, query: SQL): Promise<number> {
  const v = Number((await rows(db, query))[0]?.["v"] ?? 0);
  return Number.isFinite(v) ? v : 0;
}

/** When no sweep finished yet, the process start: the stall alert (A11) then fires only if the first sweep never ends. */
export function sweepTimestampSeconds(lastSweepAt: Date | null, now = Date.now()): number {
  const at = lastSweepAt ? lastSweepAt.getTime() : now - process.uptime() * 1000;
  return Math.round(at / 1000);
}

/**
 * Phase 7 (CONTRACT §10.1, critique M14/m12): the gauges of mesa on `GET /metrics`. Every value is one cheap query on
 * mesa's own database at scrape time.
 *
 * `vijor_mesa_sla_breaches{simulated}` counts the recorded breaches the way `KpiService.breaches` lists them: one per
 * breached kind (`respuesta`, `sitio`) of a ticket with an account, split by `sla_state.simulated`, accounts named
 * `TEST …` excluded. It only grows, so the alert A12 uses `delta(...)`.
 */
@Injectable()
export class MesaMetrics implements OnModuleInit {
  constructor(
    @Inject(MetricsRegistry) private readonly registry: MetricsRegistry,
    @Inject(DB) private readonly db: MesaDb,
    @Inject(MaintenanceService) private readonly maintenance: MaintenanceService,
  ) {}

  onModuleInit(): void {
    const db = this.db;
    this.registry.register({
      name: "vijor_mesa_last_sweep_timestamp_seconds",
      help: "Unix time of the end of the last SLA and check-in sweep (process start until the first one).",
      type: "gauge",
      collect: () => sweepTimestampSeconds(this.maintenance.lastSweepAt),
    });
    this.registry.register({
      name: "vijor_mesa_sweep_interval_seconds",
      help: "Interval of the in-process SLA sweep in seconds.",
      type: "gauge",
      collect: () => MESA_SWEEP_INTERVAL_SECONDS,
    });
    this.registry.register({
      name: "vijor_mesa_sla_breaches",
      help: "Recorded SLA breaches (one per breached kind of a ticket), TEST accounts excluded, by simulated.",
      type: "gauge",
      collect: async () => {
        const found = await rows(
          db,
          sql`select (t.sla_state->>'simulated') = 'true' as simulated,
                (count(*) filter (where t.sla_state->'breached'->>'respuesta' is not null)
                 + count(*) filter (where t.sla_state->'breached'->>'sitio' is not null))::int as v
              from tickets t
              where t.account_id is not null
                and (t.sla_state->'breached'->>'respuesta' is not null or t.sla_state->'breached'->>'sitio' is not null)
                and not exists (select 1 from account_rm a where a.account_id = t.account_id and a.company like ${`${TEST_PREFIX}%`})
              group by 1`,
        );
        const by = { true: 0, false: 0 };
        for (const r of found) by[r["simulated"] === true ? "true" : "false"] += Number(r["v"] ?? 0);
        return [
          { labels: { simulated: "false" }, value: by.false },
          { labels: { simulated: "true" }, value: by.true },
        ];
      },
    });
    this.registry.register({
      name: "vijor_mesa_tickets_open",
      help: "Tickets in an open status (nuevo, asignado, en_proceso, esperando_cliente, en_sitio).",
      type: "gauge",
      collect: () => scalar(db, sql`select count(*)::int as v from tickets where status not in ('resuelto', 'cerrado')`),
    });
    this.registry.register({
      name: "vijor_mesa_security_incidents_open",
      help: "Confirmed security incidents still open (72-hour clock running or register pending).",
      type: "gauge",
      collect: () => scalar(db, sql`select count(*)::int as v from security_incidents where status = 'abierto'`),
    });
  }
}
