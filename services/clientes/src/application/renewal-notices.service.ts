import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ClientesAvisoOperacion } from "@vijor/events";
import { type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, eq, lte } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

const DAY = 86_400_000;
const dayFmt = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "long", year: "numeric" });

const KIND: Record<string, string> = {
  licencia_microsoft: "licencia de Microsoft",
  licencia_fortinet: "licencia de Fortinet",
  licencia_antivirus: "licencia de antivirus",
  licencia_otra: "licencia",
  garantia_equipo: "garantía de equipo",
  soporte_fabricante: "soporte del fabricante",
  dominio: "dominio",
  certificado_ssl: "certificado SSL",
  enlace_carrier: "enlace de internet",
  otro: "renovación",
};

/** The notice step a renewal is in: its own notice window, 30 days, 7 days, expired. */
export function renewalStep(daysLeft: number, noticeDays: number): string | null {
  if (daysLeft < 0) return "vencido";
  if (daysLeft <= 7) return "7";
  if (daysLeft <= 30) return "30";
  if (daysLeft <= noticeDays) return "aviso";
  return null;
}

/**
 * Plan B (Pablo 17-12): licences, warranties, domains… of the customers coming due → a notice to Pablo at the renewal's
 * notice window, at 30 and 7 days and once expired (while still `vigente`).
 */
@Injectable()
export class RenewalNoticesService implements OnModuleInit, OnModuleDestroy {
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
      this.log.info({ day, n }, "renewal notices checked");
    } catch (err) {
      this.lastDay = undefined;
      this.log.error({ err }, "renewal notices failed");
    }
  }

  async notices(now = new Date()): Promise<number> {
    const rows = await this.db
      .select({ r: schema.renewals, company: schema.accounts.company })
      .from(schema.renewals)
      .innerJoin(schema.accounts, eq(schema.accounts.id, schema.renewals.accountId))
      .where(and(eq(schema.renewals.status, "vigente"), lte(schema.renewals.expiresAt, new Date(now.getTime() + 120 * DAY))));
    let n = 0;
    for (const { r, company } of rows) {
      const daysLeft = Math.floor((r.expiresAt.getTime() - now.getTime()) / DAY);
      const step = renewalStep(daysLeft, r.noticeDays);
      if (!step) continue;
      const what = `${KIND[r.kind] ?? "renovación"} «${r.description}»${r.vendor ? ` (${r.vendor})` : ""} de ${company}`;
      const text =
        step === "vencido"
          ? `Venció la ${what} el ${dayFmt.format(r.expiresAt)} y sigue sin renovar. Renuévala o márcala «No renovar».`
          : `Vence la ${what} el ${dayFmt.format(r.expiresAt)} (en ${Math.max(daysLeft, 0)} días). Cotiza la renovación con el cliente o márcala «No renovar».`;
      await this.db.transaction((tx) => this.outbox.enqueue(tx, ClientesAvisoOperacion, { kind: "renovacion", text: text.slice(0, 1000), path: "/vencimientos", key: `renovacion:${r.id}:${step}` }));
      n++;
    }
    return n;
  }
}
