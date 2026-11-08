import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, ENV, MetricsRegistry } from "@vijor/service-kit";
import { type SQL, sql } from "drizzle-orm";

import type { FactDb, FacturacionEnv } from "../application/support.js";
import { SweepService } from "../application/sweep.service.js";

async function scalar(db: Pick<FactDb, "execute">, query: SQL): Promise<number> {
  const res = (await db.execute(query)) as unknown as { rows: { v: unknown }[] };
  const v = Number(res.rows[0]?.v ?? 0);
  return Number.isFinite(v) ? v : 0;
}

/** When no all-accounts sweep finished yet, the process start: A8 then fires only if the first sweep never ends. */
export function sweepTimestampSeconds(lastSweepAt: Date | null, now = Date.now()): number {
  const at = lastSweepAt ? lastSweepAt.getTime() : now - process.uptime() * 1000;
  return Math.round(at / 1000);
}

/**
 * Phase 7 (CONTRACT §10.1, critique M14): the billing gauges on `GET /metrics`. The sweep timestamp is in memory and
 * advances on every tick, also with `BILLING_ENABLED=false`; the counts are one cheap query each on facturacion's own
 * database at scrape time.
 */
@Injectable()
export class BillingMetrics implements OnModuleInit {
  constructor(
    @Inject(MetricsRegistry) private readonly registry: MetricsRegistry,
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(SweepService) private readonly sweep: SweepService,
  ) {}

  onModuleInit(): void {
    const db = this.db;
    this.registry.register({
      name: "vijor_billing_last_sweep_timestamp_seconds",
      help: "Unix time of the end of the last all-accounts billing sweep (process start until the first one).",
      type: "gauge",
      collect: () => sweepTimestampSeconds(this.sweep.lastSweepAt),
    });
    this.registry.register({
      name: "vijor_billing_sweep_interval_seconds",
      help: "Interval of the in-process billing sweep in seconds (BILLING_SWEEP_MS / 1000).",
      type: "gauge",
      collect: () => this.env.BILLING_SWEEP_MS / 1000,
    });
    this.registry.register({
      name: "vijor_billing_enabled",
      help: "1 when BILLING_ENABLED is true (issue, charge and dunning run), 0 otherwise.",
      type: "gauge",
      collect: () => (this.env.BILLING_ENABLED ? 1 : 0),
    });
    this.registry.register({
      name: "vijor_billing_invoices_awaiting_pac",
      help: "Invoices and credit notes issued more than 1 hour ago still waiting for PAC authorization.",
      type: "gauge",
      collect: () =>
        scalar(
          db,
          sql`select ((select count(*) from invoices where status = 'borrador' and pac_status = 'pendiente' and issued_at < now() - interval '1 hour')
                + (select count(*) from credit_notes where status = 'borrador' and pac_status = 'pendiente' and issued_at < now() - interval '1 hour'))::int as v`,
        ),
    });
    this.registry.register({
      name: "vijor_billing_charges_failed_24h",
      help: "Automatic charge attempts rejected in the last 24 hours.",
      type: "gauge",
      collect: () =>
        scalar(
          db,
          sql`select count(*)::int as v from payments
              where kind = 'automatico' and status = 'rechazado' and coalesce(settled_at, requested_at) > now() - interval '24 hours'`,
        ),
    });
  }
}
