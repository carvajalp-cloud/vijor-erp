import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { FacturacionAvisoOperacion } from "@vijor/events";
import { type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, eq, lt } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

const DAY = 86_400_000;

/**
 * Plan B (Pablo 17-12): a subscription `por_instalar` for 30+ days (nothing billed until the acta is signed) → a notice to
 * Pablo, again every 30 days while it waits. notificaciones keeps one message per key.
 */
@Injectable()
export class InstallWaitService implements OnModuleInit, OnModuleDestroy {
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
      this.log.info({ day, n }, "installation-wait notices checked");
    } catch (err) {
      this.lastDay = undefined;
      this.log.error({ err }, "installation-wait notices failed");
    }
  }

  async notices(now = new Date()): Promise<number> {
    const rows = await this.db
      .select({ id: schema.subscriptions.id, accountId: schema.subscriptions.accountId, number: schema.subscriptions.contractNumber, startAt: schema.subscriptions.startAt, company: schema.accountRm.company })
      .from(schema.subscriptions)
      .leftJoin(schema.accountRm, eq(schema.accountRm.accountId, schema.subscriptions.accountId))
      .where(and(eq(schema.subscriptions.status, "por_instalar"), lt(schema.subscriptions.startAt, new Date(now.getTime() - 30 * DAY))));
    for (const r of rows) {
      const days = Math.floor((now.getTime() - r.startAt.getTime()) / DAY);
      await this.db.transaction((tx) =>
        this.outbox.enqueue(tx, FacturacionAvisoOperacion, {
          kind: "instalacion_pendiente",
          text: `${r.company ?? "Un cliente"}${r.number ? ` (contrato ${r.number})` : ""} lleva ${days} días esperando la instalación; no se factura hasta firmar el acta. Agenda la instalación o anula la venta.`,
          path: `/clientes/${r.accountId}`,
          key: `instalacion_pendiente:${r.id}:${Math.floor(days / 30)}`,
        }),
      );
    }
    return rows.length;
  }
}
