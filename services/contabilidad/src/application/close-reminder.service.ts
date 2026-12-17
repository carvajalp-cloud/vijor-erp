import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ContabilidadAvisoOperacion } from "@vijor/events";
import { type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";


/** "2026-12" → the month before. */
export function previousPeriod(now: Date): string {
  const p = new Date(now.getTime() - 5 * 3600_000);
  const d = new Date(Date.UTC(p.getUTCFullYear(), p.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

/** Plan B (Pablo 17-12): from day 5 of a month, last month still open → a notice to Pablo (again from day 10). */
@Injectable()
export class CloseReminderService implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(DB) private readonly db: Database<typeof schema>,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ENV) private readonly env: BaseEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

/** Once per Panamá day from 07:00, hourly check; tests call notices directly. */
  private timer: NodeJS.Timeout | undefined;
  private lastDay: string | undefined;

  onModuleInit(): void {
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.daily(), 3600_000);
    this.timer.unref();
    setTimeout(() => void this.daily(), 120_000).unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async daily(now = new Date()): Promise<void> {
    const panama = new Date(now.getTime() - 5 * 3600_000);
    const day = panama.toISOString().slice(0, 10);
    if (panama.getUTCHours() < 7 || this.lastDay === day) return;
    this.lastDay = day;
    try {
      const n = await this.notices(now);
      this.log.info({ day, n }, "period-close notices checked");
    } catch (err) {
      this.lastDay = undefined;
      this.log.error({ err }, "period-close notices failed");
    }
  }

  async notices(now = new Date()): Promise<number> {
    const dom = new Date(now.getTime() - 5 * 3600_000).getUTCDate();
    if (dom < 5) return 0;
    const period = previousPeriod(now);
    const [row] = await this.db.select().from(schema.periods).where(and(eq(schema.periods.period, period), eq(schema.periods.status, "abierto"))).limit(1);
    if (!row) return 0;
    const step = dom >= 10 ? "2" : "1";
    await this.db.transaction((tx) =>
      this.outbox.enqueue(tx, ContabilidadAvisoOperacion, {
        kind: "cierre_contable",
        text: `El mes ${period} sigue abierto en Contabilidad. Revisa los asientos pendientes y ciérralo cuando el contador confirme.`,
        path: "/contabilidad",
        key: `cierre_contable:${period}:${step}`,
      }),
    );
    return 1;
  }
}
