import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { type CuentaActualizada, MensajeEnviado, MensajeFallido, type PayloadOf, WhatsappRecibido, correlationRefsSchema } from "@vijor/events";
import { DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, type Tx } from "@vijor/service-kit";
import { type SQL, and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { TEMPLATES, invoiceLink, render, ticketLink, waId } from "../domain/templates.js";
import { type InboundMessage, type StatusUpdate, samePhone } from "../domain/webhook.js";
import { EmailAdapter, type NotificacionesEnv, WhatsappAdapter } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";

import type { EventMeta } from "./event-meta.js";

type Db = Database<typeof schema>;
export type NotifTx = Tx<typeof schema>;
export type AccountRmRow = typeof schema.accountRm.$inferSelect;

export type Correlation = Partial<
  Record<"ticketId" | "leadId" | "accountId" | "invoiceId" | "visitId" | "quoteId" | "contractId" | "creditNoteId" | "setupId" | "paymentId" | "suspensionId", string>
>;

export interface QueueInput {
  channel: "whatsapp" | "email";
  to: string;
  templateCode: string;
  variables: Record<string, string | number | null | undefined>;
  /** UUIDs only (ticket uuid, never TK-…); validated before anything is written (C2, N5). */
  correlation?: Correlation | undefined;
  /** Business idempotency key (CONTRACT §8.1): a second queue() with the same key returns the first message id. */
  dedupeKey?: string | undefined;
}

export interface MessageQuery {
  limit: number;
  ticketId?: string | undefined;
  accountId?: string | undefined;
  templateCode?: string | undefined;
  direction?: "in" | "out" | undefined;
}

/** A contact as stored in account_rm.contacts (this service writes the jsonb). */
export interface RmContact {
  name?: string | undefined;
  /** Contact role from clientes (A1: SECURITY_CONTACT_ROLE marks the security contact, D29). */
  role?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
}

/** settings key of the monitoreo replay cutover (N2). */
export const MONITOREO_EVENTS_SINCE = "monitoreo_events_since";

const MAX_ATTEMPTS = 5;

export function contactsOf(value: unknown): RmContact[] {
  return Array.isArray(value) ? (value as unknown[]).filter((c): c is RmContact => typeof c === "object" && c !== null) : [];
}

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
    await this.ensureCutover(MONITOREO_EVENTS_SINCE, new Date());
    await this.warnInternalNumberCollision();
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

  /**
   * Seeds the templates of the brief (idempotent). A stored row is upgraded only to a newer version of the text and only
   * when nobody edited it (`updated_by = 'system'`, D34); a row edited in the ERP always wins.
   */
  async ensureTemplates(): Promise<void> {
    await this.db
      .insert(schema.templates)
      .values(
        TEMPLATES.map((t) => ({
          code: t.code,
          channel: t.channel,
          subject: t.subject ?? null,
          body: t.body,
          waTemplateName: t.waTemplateName ?? null,
          version: t.version ?? 1,
          createdBy: "system",
          updatedBy: "system",
        })),
      )
      .onConflictDoUpdate({
        target: [schema.templates.tenantId, schema.templates.code, schema.templates.channel],
        set: { subject: sql`excluded.subject`, body: sql`excluded.body`, waTemplateName: sql`excluded.wa_template_name`, version: sql`excluded.version`, updatedAt: sql`now()` },
        // only rows that a person never edited, and only to a newer version
        setWhere: sql`${schema.templates.version} < excluded.version and ${schema.templates.updatedBy} = 'system'`,
      });
  }

  /** Replay cutover (N2): written once, at the first boot; later boots keep the first instant. */
  async ensureCutover(key: string, now: Date): Promise<void> {
    await this.db.insert(schema.settings).values({ key, value: now.toISOString() }).onConflictDoNothing();
  }

  /** Instant before which events of that kind are skipped (undefined = no cutover). */
  async cutover(tx: NotifTx, key: string): Promise<Date | undefined> {
    const [row] = await tx.select({ value: schema.settings.value }).from(schema.settings).where(eq(schema.settings.key, key)).limit(1);
    const value = row?.value;
    if (typeof value !== "string") return undefined;
    const at = new Date(value);
    return Number.isNaN(at.getTime()) ? undefined : at;
  }

  /** The staff number must never be a customer's: its alerts would land in a customer conversation and inbound from it would match a customer. */
  private async warnInternalNumberCollision(): Promise<void> {
    const internal = this.env.NOTIF_INTERNAL_WHATSAPP;
    if (!internal) return;
    const rows = await this.db.select({ accountId: schema.accountRm.accountId, whatsapp: schema.accountRm.whatsapp, contacts: schema.accountRm.contacts }).from(schema.accountRm);
    const clash = rows.filter((a) => samePhone(a.whatsapp, internal) || contactsOf(a.contacts).some((c) => samePhone(c.phone, internal)));
    if (clash.length > 0) {
      this.log.warn({ accounts: clash.map((a) => a.accountId) }, "NOTIF_INTERNAL_WHATSAPP matches a customer WhatsApp or contact phone; use a staff-only number");
    }
  }

  /**
   * Queues a rendered message inside the caller's transaction. The correlation is validated first (a non-UUID throws
   * inside the consumer transaction → retry/DLQ visible, instead of a silent re-send loop in tick()). With a dedupe key,
   * a second call returns the id of the first message and writes nothing.
   */
  async queue(tx: NotifTx, input: QueueInput): Promise<string> {
    const refs = correlationRefsSchema.parse(input.correlation ?? {});
    const correlation: Record<string, string> = {};
    for (const [k, v] of Object.entries(refs)) if (typeof v === "string") correlation[k] = v;
    if (input.dedupeKey) {
      const existing = await this.messageByDedupe(tx, input.dedupeKey);
      if (existing) return existing;
    }
    const [tpl] = await tx
      .select()
      .from(schema.templates)
      .where(and(eq(schema.templates.code, input.templateCode), eq(schema.templates.channel, input.channel), eq(schema.templates.active, true)))
      .limit(1);
    const fallback = TEMPLATES.find((t) => t.code === input.templateCode && t.channel === input.channel);
    const body = tpl?.body ?? fallback?.body;
    if (!body) throw new Error(`template ${input.templateCode}/${input.channel} not found`);
    const subject = tpl?.subject ?? fallback?.subject;
    const to = input.channel === "whatsapp" ? waId(input.to) : input.to.trim().toLowerCase();
    const conversationId = await this.ensureConversation(tx, input.channel, to, undefined, { leadId: refs.leadId, accountId: refs.accountId });
    const inserted = await tx
      .insert(schema.messages)
      .values({
        id: uuidv7(),
        direction: "out",
        channel: input.channel,
        toAddr: to,
        conversationId,
        templateCode: input.templateCode,
        variables: input.variables,
        subject: subject ? render(subject, input.variables) : null,
        body: render(body, input.variables),
        status: "queued",
        correlation,
        dedupeKey: input.dedupeKey ?? null,
      })
      .onConflictDoNothing({ target: schema.messages.dedupeKey })
      .returning({ id: schema.messages.id });
    if (inserted[0]) return inserted[0].id;
    // a concurrent transaction committed the same dedupe key between our check and our insert
    const winner = input.dedupeKey ? await this.messageByDedupe(tx, input.dedupeKey) : undefined;
    if (!winner) throw new Error(`message ${input.templateCode} was not inserted`);
    return winner;
  }

  /**
   * Internal alert on both staff channels (`NOTIF_INTERNAL_*`, decision 10): an unset one skips that channel with a warn
   * and writes no row. Internal messages never carry an accountId.
   */
  async queueInternal(
    tx: NotifTx,
    templateCode: string,
    variables: Record<string, string | number>,
    dedupeKey: (channel: "whatsapp" | "email") => string,
    correlation: Correlation,
    channels: ("whatsapp" | "email")[] = ["whatsapp", "email"],
  ): Promise<void> {
    for (const channel of channels) {
      const to = channel === "whatsapp" ? this.env.NOTIF_INTERNAL_WHATSAPP : this.env.NOTIF_INTERNAL_EMAIL;
      if (!to) {
        this.log.warn({ template: templateCode, channel }, "internal recipient not configured");
        continue;
      }
      await this.queue(tx, { channel, to, templateCode, variables, correlation, dedupeKey: dedupeKey(channel) });
    }
  }

  private async messageByDedupe(tx: NotifTx, dedupeKey: string): Promise<string | undefined> {
    const [row] = await tx.select({ id: schema.messages.id }).from(schema.messages).where(eq(schema.messages.dedupeKey, dedupeKey)).limit(1);
    return row?.id;
  }

  private async ensureConversation(
    tx: NotifTx,
    channel: "whatsapp" | "email",
    addr: string,
    profileName: string | undefined,
    refs: { leadId?: string | undefined; accountId?: string | undefined },
    inbound = false,
  ): Promise<string> {
    const [existing] = await tx.select().from(schema.conversations).where(and(eq(schema.conversations.channel, channel), eq(schema.conversations.waId, addr))).limit(1);
    const now = new Date();
    if (existing) {
      const patch: Partial<typeof schema.conversations.$inferInsert> = { updatedAt: now };
      if (inbound) patch.lastInAt = now;
      else patch.lastOutAt = now;
      if (profileName) patch.profileName = profileName;
      // an inbound match is the latest truth; outbound correlations only fill gaps
      if (refs.leadId && (inbound || !existing.leadId)) patch.leadId = refs.leadId;
      if (refs.accountId && (inbound || !existing.accountId)) patch.accountId = refs.accountId;
      await tx.update(schema.conversations).set(patch).where(eq(schema.conversations.id, existing.id));
      return existing.id;
    }
    const id = uuidv7();
    await tx.insert(schema.conversations).values({
      id,
      channel,
      waId: addr,
      profileName: profileName ?? null,
      leadId: refs.leadId ?? null,
      accountId: refs.accountId ?? null,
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
          const errMessage = err instanceof Error ? err.message : String(err);
          await this.db.transaction(async (tx) => {
            await tx.update(schema.messages).set({ attempts, status: final ? "failed" : "queued", error: errMessage }).where(eq(schema.messages.id, m.id));
            if (final) await this.outbox.enqueue(tx, MensajeFallido, { messageId: m.id, channel: m.channel, to: m.toAddr, error: errMessage, correlation: m.correlation });
            // D29: a legal security notice that never reached the customer alerts the staff (the alert's own failure raises nothing)
            if (final && (m.templateCode === "incidente_seguridad_aviso" || m.templateCode === "incidente_seguridad_recordatorio")) {
              const v = (m.variables ?? {}) as Record<string, string | undefined>;
              const ticketId = m.correlation["ticketId"];
              const vars = {
                number: v["number"] ?? "",
                company: v["company"] ?? "el cliente",
                channelLabel: m.channel === "whatsapp" ? "WhatsApp" : "correo",
                to: m.toAddr,
                error: errMessage.slice(0, 200),
                link: ticketId ? ticketLink(this.env.ERP_URL, ticketId) : "",
              };
              await this.queueInternal(tx, "incidente_seguridad_aviso_fallido", vars, (ch) => `incidente_seguridad_aviso_fallido:${m.id}:${ch}`, ticketId ? { ticketId } : {});
            }
            // Phase 4 (§7.4): an undelivered prior notice of suspension blocks the automatic suspension; the staff are told
            if (final && m.templateCode === "aviso_suspension") {
              const v = (m.variables ?? {}) as Record<string, string | undefined>;
              const invoiceId = m.correlation["invoiceId"];
              const vars = {
                number: v["number"] ?? "",
                company: v["company"] ?? "el cliente",
                channelLabel: m.channel === "whatsapp" ? "WhatsApp" : "correo",
                to: m.toAddr,
                error: errMessage.slice(0, 200),
                link: invoiceId ? invoiceLink(this.env.ERP_URL, invoiceId) : "",
              };
              await this.queueInternal(tx, "aviso_suspension_fallido", vars, (ch) => `aviso_suspension_fallido:${m.id}:${ch}`, invoiceId ? { invoiceId } : {});
            }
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
    const from = waId(m.from);
    const account = await this.matchAccount(tx, from);
    const leads = account ? [] : await tx.select().from(schema.leadRm).where(inArray(schema.leadRm.stage, ["nuevo", "visita", "cotizado", "contrato"])).orderBy(desc(schema.leadRm.updatedAt));
    const lead = leads.find((l) => samePhone(l.phone, from));
    const correlation: Record<string, string> = { ...(account ? { accountId: account.accountId } : {}), ...(lead ? { leadId: lead.leadId } : {}) };
    const conversationId = await this.ensureConversation(tx, "whatsapp", from, m.profileName, { accountId: account?.accountId, leadId: lead?.leadId }, true);
    await tx.insert(schema.messages).values({
      id: uuidv7(),
      direction: "in",
      channel: "whatsapp",
      toAddr: "vijor",
      fromAddr: from,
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
      from,
      ...(m.profileName ? { profileName: m.profileName } : {}),
      ...(m.text ? { text: m.text } : {}),
      ...(m.mediaType ? { mediaType: m.mediaType } : {}),
      receivedAt: m.timestamp.toISOString(),
      ...(account ? { matchedAccountId: account.accountId } : {}),
      ...(lead ? { matchedLeadId: lead.leadId } : {}),
    });
    return { duplicate: false };
  }

  /**
   * Customer of an inbound number (trap #39, N41): active (or suspended, Phase 4) accounts, newest `updated_at` first; the account WhatsApp wins
   * over a contact phone; an unknown number falls back to the account of its conversation (set by an earlier
   * customer-facing outbound of that account) when that account is active.
   */
  async matchAccount(tx: NotifTx, from: string): Promise<AccountRmRow | undefined> {
    // Phase 4 (P16): a suspended account is still the customer of its number (mesa opens the exempt ticket and the reply
    // is ticket_abierto_suspendida); only cancelled accounts stop matching
    const accounts = await tx.select().from(schema.accountRm).where(inArray(schema.accountRm.status, ["activo", "suspendido"])).orderBy(desc(schema.accountRm.updatedAt));
    const byWhatsapp = accounts.find((a) => samePhone(a.whatsapp, from));
    if (byWhatsapp) return byWhatsapp;
    const byContact = accounts.find((a) => contactsOf(a.contacts).some((c) => samePhone(c.phone, from)));
    if (byContact) return byContact;
    const [conversation] = await tx
      .select({ accountId: schema.conversations.accountId })
      .from(schema.conversations)
      .where(and(eq(schema.conversations.channel, "whatsapp"), eq(schema.conversations.waId, from)))
      .limit(1);
    const accountId = conversation?.accountId;
    return accountId ? accounts.find((a) => a.accountId === accountId) : undefined;
  }

  async applyStatuses(tx: NotifTx, statuses: StatusUpdate[]): Promise<void> {
    for (const s of statuses) {
      await tx
        .update(schema.messages)
        .set({ status: s.status, ...(s.error ? { error: s.error } : {}) })
        .where(and(eq(schema.messages.providerId, s.providerId), or(isNull(schema.messages.status), sql`${schema.messages.status} <> 'read'`)));
    }
  }

  // ── tickets ↔ conversations ─────────────────────────────────────────────────

  /** The WhatsApp thread now feeds this ticket (mesa.ticket.creado, adoption N41, follow-ups). */
  async bindTicket(tx: NotifTx, conversationId: string, ticketId: string): Promise<void> {
    await tx.update(schema.conversations).set({ openTicketId: ticketId, updatedAt: new Date() }).where(eq(schema.conversations.id, conversationId));
  }

  /** Clears open_ticket_id wherever it still points at the ticket (resuelto, cerrado; idempotent). */
  async unbindTicket(tx: NotifTx, ticketId: string): Promise<void> {
    await tx.update(schema.conversations).set({ openTicketId: null, updatedAt: new Date() }).where(eq(schema.conversations.openTicketId, ticketId));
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

  /** clientes.cuenta.actualizada (F13.4): snapshot upsert including the status; never a welcome (trap #40). */
  async applyAccountSnapshot(tx: NotifTx, p: PayloadOf<typeof CuentaActualizada>, _meta: EventMeta): Promise<void> {
    await this.upsertAccountRm(tx, {
      accountId: p.accountId,
      company: p.company,
      whatsapp: p.whatsapp,
      billingEmail: p.billingEmail,
      contacts: p.contacts.map((c) => ({ name: c.name, role: c.role, phone: c.phone, email: c.email })),
      status: p.status,
    });
  }

  async account(tx: NotifTx, accountId: string): Promise<AccountRmRow | undefined> {
    const [row] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId)).limit(1);
    return row;
  }

  async lead(leadId: string) {
    const [l] = await this.db.select().from(schema.leadRm).where(eq(schema.leadRm.leadId, leadId));
    return l;
  }

  // ── queries for the ERP ─────────────────────────────────────────────────────

  listMessages(q: MessageQuery) {
    const where: SQL[] = [];
    if (q.ticketId) where.push(sql`${schema.messages.correlation}->>'ticketId' = ${q.ticketId}`);
    if (q.accountId) where.push(sql`${schema.messages.correlation}->>'accountId' = ${q.accountId}`);
    if (q.templateCode) where.push(eq(schema.messages.templateCode, q.templateCode));
    if (q.direction) where.push(eq(schema.messages.direction, q.direction));
    return this.db
      .select()
      .from(schema.messages)
      .where(where.length > 0 ? and(...where) : undefined)
      .orderBy(desc(schema.messages.at))
      .limit(q.limit);
  }

  listConversations(limit = 100) {
    return this.db.query.conversations.findMany({ orderBy: [desc(schema.conversations.updatedAt)], limit, with: { messages: { orderBy: [desc(schema.messages.at)], limit: 1 } } });
  }
}
