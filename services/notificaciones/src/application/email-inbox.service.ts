import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { DB, type Database, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import { inboundSkipReason } from "../domain/email-inbound.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";
import { GraphMail } from "../infrastructure/graph-mail.js";

import { NotifyService } from "./notify.service.js";

type Db = Database<typeof schema>;
/** `settings` row: receivedDateTime of the last inbox message handled (the next read starts there; webhook_inbox dedupes). */
const CURSOR_KEY = "email_inbox_since";
const FIRST_TICK_MS = 15_000;

/**
 * In-process loop that reads the Microsoft 365 mailbox (`MAIL_GRAPH_MAILBOX`) every `MAIL_INBOX_POLL_MS`. Each new
 * message is recorded once (webhook_inbox `email`) and, unless it is ours, automatic or a list, published as
 * `notificaciones.correo.recibido` (ventas: known lead → timeline, unknown sender → new lead). It never marks,
 * moves or deletes mail: the mailbox stays as the staff see it in Outlook. The first run starts at "now" (no
 * backfill of old mail). Off unless MAIL_INBOX_ENABLED=true and Graph is configured.
 */
@Injectable()
export class EmailInbox implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private first: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(GraphMail) private readonly graph: GraphMail,
    @Inject(NotifyService) private readonly notify: NotifyService,
  ) {}

  get enabled(): boolean {
    return this.env.MAIL_INBOX_ENABLED && this.graph.configured;
  }

  onModuleInit(): void {
    if (!this.enabled) {
      this.log.info({ inbox: this.env.MAIL_INBOX_ENABLED, graph: this.graph.configured }, "email inbox reader off");
      return;
    }
    this.log.info({ mailbox: this.graph.mailbox, everyMs: this.env.MAIL_INBOX_POLL_MS }, "email inbox reader on");
    this.first = setTimeout(() => void this.tick(), FIRST_TICK_MS);
    this.first.unref();
    this.timer = setInterval(() => void this.tick(), this.env.MAIL_INBOX_POLL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  /** One read of the inbox. Public for the tests and for a manual run. */
  async tick(now = new Date()): Promise<{ read: number; published: number }> {
    if (this.running || !this.enabled) return { read: 0, published: 0 };
    this.running = true;
    let read = 0;
    let published = 0;
    try {
      const since = await this.cursor(now);
      const list = await this.graph.inboxSince(since);
      const own = { mailbox: this.graph.mailbox, ignoreDomains: this.ignoreDomains() };
      let last = since;
      for (const m of list) {
        read++;
        const skip = inboundSkipReason(m, own);
        try {
          const r = await this.db.transaction((tx) => this.notify.inboundEmail(tx, m, skip));
          if (r.published) published++;
        } catch (err) {
          // one bad message must not stop the mailbox: it is logged (no body) and the read moves on
          this.log.warn({ err: err instanceof Error ? err.message : String(err), receivedAt: m.receivedAt }, "inbound e-mail not recorded");
        }
        last = m.receivedAt;
      }
      if (last !== since) await this.saveCursor(last);
      if (published > 0) this.log.info({ read, published }, "email inbox read");
    } catch (err) {
      this.log.warn({ err: err instanceof Error ? err.message : String(err) }, "email inbox read failed; retried on the next tick");
    } finally {
      this.running = false;
    }
    return { read, published };
  }

  private ignoreDomains(): string[] {
    return this.env.MAIL_INBOX_IGNORE_DOMAINS.split(",")
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
  }

  private async cursor(now: Date): Promise<string> {
    const row = await this.db.query.settings.findFirst({ where: eq(schema.settings.key, CURSOR_KEY) });
    const at = (row?.value as { at?: string } | undefined)?.at;
    if (at) return at;
    const start = now.toISOString().replace(/\.\d{3}Z$/, "Z");
    await this.saveCursor(start);
    return start;
  }

  private async saveCursor(at: string): Promise<void> {
    await this.db
      .insert(schema.settings)
      .values({ key: CURSOR_KEY, value: { at } })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value: { at }, updatedAt: new Date() } });
  }
}
