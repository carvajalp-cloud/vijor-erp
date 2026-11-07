import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { MensajeEnviado, MensajeFallido, WhatsappRecibido } from "@vijor/events";
import { DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, type Tx } from "@vijor/service-kit";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { TEMPLATES, render, waId } from "../domain/templates.js";
import { type InboundMessage, type StatusUpdate, samePhone } from "../domain/webhook.js";
import { EmailAdapter, type NotificacionesEnv, WhatsappAdapter } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
export type NotifTx = Tx<typeof schema>;

export type Correlation = Partial<Record<"ticketId" | "leadId" | "accountId" | "invoiceId" | "visitId" | "quoteId" | "contractId", string>>;

export interface QueueInput {
  channel: "whatsapp" | "email";
  to: string;
  templateCode: string;
  variables: Record<string, string | number | null | undefined>;
  correlation?: Correlation | undefined;
}

const MAX_ATTEMPTS = 5;

/**
 * Outbound: consumers queue a message row inside their transaction; the dispatcher
 * sends after commit (same idea as the outbox) and publishes mensaje.enviado|fallido.
 * Inbound: webhook payloads become conversations + `notificaciones.whatsapp.recibido`.
 */
@Injectable()
export class NotifyService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(WhatsappAdapter) private readonly whatsapp: WhatsappAdapter,
    @Inject(EmailAdapter) private readonly email: EmailAdapter,
  ) {}

  async onModuleInit() {
    await this.ensureTemplates();
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.tick(), 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** For code that runs outside an event handler (jobs, controllers). */
  inTransaction<T>(fn: (tx: NotifTx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /** Seeds the templates of the brief (idempotent; existing rows win so the ERP can edit them). */
  async ensureTemplates(): Promise<void> {
    await this.db
      .insert(schema.templates)
      .values(TEMPLATES.map((t) => ({ code: t.code, channel: t.channel, subject: t.subject ?? null, body: t.body, createdBy: "system", updatedBy: "system" })))
      .onConflictDoNothing();
  }

  /** Queues a rendered message inside the caller's transaction. */
  async queue(tx: NotifTx, input: QueueInput): Promise<string> {
    const [tpl] = await tx
      .select()
      .from(schema.templates)
      .where(and(eq(schema.templates.code, input.templateCode), eq(schema.templates.channel, input.channel), eq(schema.templates.active, true)))
      .limit(1);
    const fallback = TEMPLATES.find((t) => t.code === input.templateCode && t.channel === input.channel);
    const body = tpl?.body ?? fallback?.body;
    if (!body) throw new Error(`template ${input.templateCode}/${input.channel} not found`);
    const to = input.channel === "whatsapp" ? waId(input.to) : input.to.trim().toLowerCase();
    const id = uuidv7();
    const conversationId = await this.ensureConversation(tx, input.channel, to, undefined, input.correlation);
    await tx.insert(schema.messages).values({
      id,
      direction: "out",
      channel: input.channel,
      toAddr: to,
      conversationId,
      templateCode: input.templateCode,
      variables: input.variables,
      subject: tpl?.subject ?? fallback?.subject ? render(tpl?.subject ?? fallback?.subject ?? "", input.variables) : null,
      body: render(body, input.variables),
      status: "queued",
      correlation: input.correlation ?? {},
    });
    return id;
  }

  private async ensureConversation(tx: NotifTx, channel: "whatsapp" | "email", addr: string, profileName: string | undefined, correlation: Correlation | undefined, inbound = false): Promise<string> {
    const [existing] = await tx.select().from(schema.conversations).where(and(eq(schema.conversations.channel, channel), eq(schema.conversations.waId, addr))).limit(1);
    const now = new Date();
    if (existing) {
      const patch: Partial<typeof schema.conversations.$inferInsert> = { updatedAt: now };
      if (inbound) patch.lastInAt = now;
      else patch.lastOutAt = now;
      if (profileName) patch.profileName = profileName;
      // an inbound match is the latest truth; outbound correlations only fill gaps
      if (correlation?.leadId && (inbound || !existing.leadId)) patch.leadId = correlation.leadId;
      if (correlation?.accountId && (inbound || !existing.accountId)) patch.accountId = correlation.accountId;
      await tx.update(schema.conversations).set(patch).where(eq(schema.conversations.id, existing.id));
      return existing.id;
    }
    const id = uuidv7();
    await tx.insert(schema.conversations).values({
      id,
      channel,
      waId: addr,
      profileName: profileName ?? null,
      leadId: correlation?.leadId ?? null,
      accountId: correlation?.accountId ?? null,
      lastInAt: inbound ? now : null,
      lastOutAt: inbound ? null : now,
      createdBy: "system",
      updatedBy: "system",
    });
    return id;
  }

  /** One dispatch pass: sends queued messages through the adapters. Public for tests and demos. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const rows = await this.db
        .select()
        .from(schema.messages)
        .where(and(eq(schema.messages.direction, "out"), eq(schema.messages.status, "queued"), lt(schema.messages.attempts, MAX_ATTEMPTS)))
        .orderBy(schema.messages.at)
        .limit(20);
      for (const m of rows) {
        try {
          const r = m.channel === "whatsapp" ? await this.whatsapp.sendText(m.toAddr, m.body) : await this.email.send(m.toAddr, m.subject ?? "Vijor Networks", m.body);
          await this.db.transaction(async (tx) => {
            await tx.update(schema.messages).set({ status: "sent", providerId: r.providerId, sentAt: new Date(), attempts: m.attempts + 1, error: null }).where(eq(schema.messages.id, m.id));
            await this.outbox.enqueue(tx, MensajeEnviado, { messageId: m.id, channel: m.channel, to: m.toAddr, ...(m.templateCode ? { templateCode: m.templateCode } : {}), correlation: m.correlation });
          });
          sent++;
          this.log.info({ id: m.id, channel: m.channel, to: m.toAddr, template: m.templateCode, simulated: r.simulated }, "message sent");
        } catch (err) {
          const attempts = m.attempts + 1;
          const final = attempts >= MAX_ATTEMPTS;
          await this.db.transaction(async (tx) => {
            await tx.update(schema.messages).set({ attempts, status: final ? "failed" : "queued", error: err instanceof Error ? err.message : String(err) }).where(eq(schema.messages.id, m.id));
            if (final) await this.outbox.enqueue(tx, MensajeFallido, { messageId: m.id, channel: m.channel, to: m.toAddr, error: err instanceof Error ? err.message : String(err), correlation: m.correlation });
          });
          this.log.warn({ id: m.id, attempts, err }, "message send failed");
        }
      }
    } finally {
      this.running = false;
    }
    return sent;
  }

  // ── inbound ─────────────────────────────────────────────────────────────────

  /** Idempotent by Meta message id (webhook_inbox). Matches customer/lead by phone and publishes `notificaciones.whatsapp.recibido`. */
  async inbound(tx: NotifTx, m: InboundMessage): Promise<{ duplicate: boolean }> {
    const claimed = await tx.insert(schema.webhookInbox).values({ source: "whatsapp", externalId: m.messageId, payload: m }).onConflictDoNothing().returning({ externalId: schema.webhookInbox.externalId });
    if (claimed.length === 0) return { duplicate: true };
    const accounts = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.status, "activo"));
    const account = accounts.find((a) => samePhone(a.whatsapp, m.from) || (a.contacts as { phone?: string }[]).some((c) => samePhone(c.phone, m.from)));
    const leads = account ? [] : await tx.select().from(schema.leadRm).where(inArray(schema.leadRm.stage, ["nuevo", "visita", "cotizado", "contrato"])).orderBy(desc(schema.leadRm.updatedAt));
    const lead = leads.find((l) => samePhone(l.phone, m.from));
    const correlation: Record<string, string> = { ...(account ? { accountId: account.accountId } : {}), ...(lead ? { leadId: lead.leadId } : {}) };
    const conversationId = await this.ensureConversation(tx, "whatsapp", m.from, m.profileName, correlation, true);
    await tx.insert(schema.messages).values({
      id: uuidv7(),
      direction: "in",
      channel: "whatsapp",
      toAddr: "vijor",
      fromAddr: m.from,
      conversationId,
      body: m.text ?? `[${m.mediaType ?? "media"}]`,
      status: "received",
      providerId: m.messageId,
      correlation,
      at: m.timestamp,
    });
    await tx.update(schema.webhookInbox).set({ processedAt: new Date() }).where(and(eq(schema.webhookInbox.source, "whatsapp"), eq(schema.webhookInbox.externalId, m.messageId)));
    await this.outbox.enqueue(tx, WhatsappRecibido, {
      messageId: m.messageId,
      conversationId,
      from: m.from,
      ...(m.profileName ? { profileName: m.profileName } : {}),
      ...(m.text ? { text: m.text } : {}),
      ...(m.mediaType ? { mediaType: m.mediaType } : {}),
      receivedAt: m.timestamp.toISOString(),
      ...(account ? { matchedAccountId: account.accountId } : {}),
      ...(lead ? { matchedLeadId: lead.leadId } : {}),
    });
    return { duplicate: false };
  }

  async applyStatuses(tx: NotifTx, statuses: StatusUpdate[]): Promise<void> {
    for (const s of statuses) {
      await tx
        .update(schema.messages)
        .set({ status: s.status, ...(s.error ? { error: s.error } : {}) })
        .where(and(eq(schema.messages.providerId, s.providerId), or(isNull(schema.messages.status), sql`${schema.messages.status} <> 'read'`)));
    }
  }

  // ── read models ─────────────────────────────────────────────────────────────

  async upsertLeadRm(tx: NotifTx, lead: { leadId: string; name: string; phone?: string | undefined; email?: string | undefined; company?: string | undefined; stage: string }) {
    const values = { name: lead.name, phone: lead.phone ?? null, email: lead.email ?? null, company: lead.company ?? null, stage: lead.stage, updatedAt: new Date() };
    await tx.insert(schema.leadRm).values({ leadId: lead.leadId, ...values }).onConflictDoUpdate({ target: schema.leadRm.leadId, set: values });
  }

  async setLeadStage(tx: NotifTx, leadId: string, stage: string) {
    await tx.update(schema.leadRm).set({ stage, updatedAt: new Date() }).where(eq(schema.leadRm.leadId, leadId));
  }

  async upsertAccountRm(tx: NotifTx, a: { accountId: string; company: string; whatsapp?: string | undefined; billingEmail?: string | undefined; contacts: unknown[]; status?: string | undefined }) {
    const values = { company: a.company, whatsapp: a.whatsapp ?? null, billingEmail: a.billingEmail ?? null, contacts: a.contacts, status: a.status ?? "activo", updatedAt: new Date() };
    await tx.insert(schema.accountRm).values({ accountId: a.accountId, ...values }).onConflictDoUpdate({ target: schema.accountRm.accountId, set: values });
  }

  async lead(leadId: string) {
    const [l] = await this.db.select().from(schema.leadRm).where(eq(schema.leadRm.leadId, leadId));
    return l;
  }

  // ── queries for the ERP ─────────────────────────────────────────────────────

  listMessages(limit = 100) {
    return this.db.select().from(schema.messages).orderBy(desc(schema.messages.at)).limit(limit);
  }

  listConversations(limit = 100) {
    return this.db.query.conversations.findMany({ orderBy: [desc(schema.conversations.updatedAt)], limit, with: { messages: { orderBy: [desc(schema.messages.at)], limit: 1 } } });
  }
}
