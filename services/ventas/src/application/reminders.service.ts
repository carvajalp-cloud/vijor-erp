import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { type PayloadOf, RecordatorioVentas } from "@vijor/events";
import { DB, type Database, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, eq, lte } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import * as schema from "../infrastructure/db/index.js";

import { type AccountDraft, ContractsService } from "./contracts.service.js";
import { QuotesService } from "./quotes.service.js";

type Db = Database<typeof schema>;
const DAY = 86_400_000;
/** Plan A (Pablo 16-12): reminder days after sending (e-mail only; Vijor never writes first on WhatsApp). */
export const REMINDER_DAYS = [3, 7] as const;
const EVERY_MS = 6 * 3600_000;

/** Quotes and contracts that wait for the customer get an e-mail reminder on day 3 and day 7 (once each, lead_events). */
@Injectable()
export class RemindersService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(QuotesService) private readonly quotes: QuotesService,
    @Inject(ContractsService) private readonly contracts: ContractsService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ENV) private readonly env: { ENV_NAME: string },
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  onApplicationBootstrap() {
    if (this.env.ENV_NAME === "test") return;
    const run = () => void this.sweep().catch((err: unknown) => this.log.error({ err }, "sales reminders failed"));
    this.timer = setInterval(run, EVERY_MS);
    this.timer.unref();
    setTimeout(run, 120_000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** The highest reminder day already reached by a document sent at `sentAt` (0 = none yet). */
  static dueDay(sentAt: Date, now: Date): number {
    const days = (now.getTime() - sentAt.getTime()) / DAY;
    return [...REMINDER_DAYS].reverse().find((d) => days >= d) ?? 0;
  }

  async sweep(now = new Date()): Promise<number> {
    const since = new Date(now.getTime() - 14 * DAY);
    let sent = 0;
    const quotes = await this.db.query.quotes.findMany({ where: and(eq(schema.quotes.status, "enviada"), lte(schema.quotes.sentAt, new Date(now.getTime() - REMINDER_DAYS[0] * DAY))), with: { lead: true }, limit: 200 });
    for (const q of quotes) {
      if (!q.sentAt || q.sentAt < since || q.kind === "visita_extra" || q.validUntil < now) continue;
      const day = RemindersService.dueDay(q.sentAt, now);
      if (!q.lead.email || day === 0) continue;
      if (await this.emit(q.leadId, { kind: "cotizacion", id: q.id, number: q.number, leadId: q.leadId, day, contact: { name: q.lead.contactName, email: q.lead.email }, link: { url: this.quotes.publicLink(q.id, q.token) } })) sent++;
    }
    const contracts = await this.db.query.contracts.findMany({ where: and(eq(schema.contracts.status, "enviado"), lte(schema.contracts.sentAt, new Date(now.getTime() - REMINDER_DAYS[0] * DAY))), limit: 200 });
    for (const c of contracts) {
      if (!c.sentAt || c.sentAt < since) continue;
      const day = RemindersService.dueDay(c.sentAt, now);
      const draft = c.accountDraft as AccountDraft;
      if (!draft.billingEmail || day === 0) continue;
      const name = draft.contacts[0]?.name ?? draft.company;
      if (await this.emit(c.leadId, { kind: "contrato", id: c.id, number: c.number, leadId: c.leadId, day, contact: { name, email: draft.billingEmail }, link: { url: this.contracts.publicLink(c.id, c.token) } })) sent++;
    }
    if (sent > 0) this.log.info({ sent }, "sales reminders queued");
    return sent;
  }

  private async emit(leadId: string, payload: PayloadOf<typeof RecordatorioVentas>): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const done = await tx.query.leadEvents.findMany({ where: and(eq(schema.leadEvents.leadId, leadId), eq(schema.leadEvents.kind, "recordatorio_enviado")) });
      if (done.some((e) => { const d = e.data as { id?: string; day?: number } | null; return d !== null && d.id === payload.id && (d.day ?? 0) >= payload.day; })) return false;
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId, kind: "recordatorio_enviado", data: { id: payload.id, kind: payload.kind, day: payload.day } });
      await this.outbox.enqueue(tx, RecordatorioVentas, payload);
      return true;
    });
  }
}
