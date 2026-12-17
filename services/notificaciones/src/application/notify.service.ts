import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit, Optional } from "@nestjs/common";
import { CorreoRecibido, type CuentaActualizada, MensajeEnviado, MensajeFallido, type PayloadOf, PreferenciaCambiada, WhatsappRecibido, correlationRefsSchema } from "@vijor/events";
import { type Bucket, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, StorageService, type Tx } from "@vijor/service-kit";
import { type SQL, and, count, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { inboundText } from "../domain/email-inbound.js";
import { marketingEmailHeaders, optOutKeyword, suppressionAddress, waTemplateOf } from "../domain/optout.js";
import { type InboundRoute, SALES_CODES, SALES_CONTEXT_DAYS, looksLikeSupport, routeInbound } from "../domain/routing.js";
import { MARKETING_TEMPLATE_CODE, RETIRED_TEMPLATES, TEMPLATES, invoiceLink, render, ticketLink, waId } from "../domain/templates.js";
import { type InboundMessage, type StatusUpdate, samePhone } from "../domain/webhook.js";
import { FIRST_CONTACT_HELD, type TemplateVars, WINDOW_24H_MS, type WhatsappDelivery, adminApproval, autoSendCode, needsFirstContactApproval, whatsappDelivery } from "../domain/whatsapp.js";
import { EmailAdapter, type NotificacionesEnv, type SendResult, WhatsappAdapter } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";
import type { InboxMessage } from "../infrastructure/graph-mail.js";

import type { EventMeta } from "./event-meta.js";

type Db = Database<typeof schema>;
export type NotifTx = Tx<typeof schema>;
export type AccountRmRow = typeof schema.accountRm.$inferSelect;

export type Correlation = Partial<
  Record<
    "ticketId" | "leadId" | "accountId" | "invoiceId" | "visitId" | "quoteId" | "contractId" | "creditNoteId" | "setupId" | "paymentId" | "suspensionId" | "sendId",
    string
  >
>;

/** O4: a stored file attached to an e-mail row (`variables.attachment`). */
export interface StoredFile {
  bucket: Bucket;
  key: string;
  filename: string;
  contentType: string;
}
const ATTACHABLE: ReadonlySet<string> = new Set(["reportes"]);
export function attachmentOf(v: Record<string, unknown>): StoredFile | undefined {
  const a = v["attachment"] as Partial<StoredFile> | undefined;
  if (!a || typeof a !== "object" || typeof a.key !== "string" || typeof a.filename !== "string" || !ATTACHABLE.has(String(a.bucket))) return undefined;
  return { bucket: a.bucket as Bucket, key: a.key, filename: a.filename, contentType: typeof a.contentType === "string" ? a.contentType : "application/pdf" };
}

export interface QueueInput {
  channel: "whatsapp" | "email";
  to: string;
  templateCode: string;
  variables: Record<string, string | number | null | undefined>;
  /** Stored in `messages.variables` beside `variables` but never rendered (Phase 6: `waTemplate`, e-mail `headers`). */
  extra?: Record<string, unknown> | undefined;
  /** UUIDs only (ticket uuid, never TK-…); validated before anything is written (C2, N5). */
  correlation?: Correlation | undefined;
  /** Business idempotency key (CONTRACT §8.1): a second queue() with the same key returns the first message id. */
  dedupeKey?: string | undefined;
  /**
   * Phase 6 (§6): the row is written as `failed` with this error and `mensaje.fallido` is published in the same
   * transaction (a mercadeo message to a suppressed address: `baja`). Only when the row is new (a dedupe hit publishes nothing).
   */
  failWith?: string | undefined;
  /** Written as `held` with this reason: it waits in Mensajes for an admin (any channel), like a WhatsApp first contact. */
  hold?: string | undefined;
}

export type SuppressionSource = "whatsapp_palabra" | "enlace_correo" | "staff";

/** `messages.error` of a mercadeo WhatsApp refused in real mode: no Meta template and no customer message in the last 24 h (D26). */
export const WA_TEMPLATE_REQUIRED = "plantilla_meta_requerida";
/** `messages.error` of a mercadeo message to a suppressed address (D18). */
export const SUPPRESSED = "baja";

type MessageRow = typeof schema.messages.$inferSelect;

export interface MessageQuery {
  limit: number;
  ticketId?: string | undefined;
  accountId?: string | undefined;
  templateCode?: string | undefined;
  direction?: "in" | "out" | undefined;
  channel?: "whatsapp" | "email" | undefined;
}

/** A contact as stored in account_rm.contacts (this service writes the jsonb). */
export interface RmContact {
  name?: string | undefined;
  /** Contact role from clientes (A1: SECURITY_CONTACT_ROLE marks the security contact, D29). */
  role?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
}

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
  private heldTimer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(WhatsappAdapter) private readonly whatsapp: WhatsappAdapter,
    @Inject(EmailAdapter) private readonly email: EmailAdapter,
    @Optional() @Inject(StorageService) private readonly storage?: StorageService,
  ) {}

  async onModuleInit() {
    await this.ensureTemplates();
    await this.warnInternalNumberCollision();
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.tick(), 1000);
    this.timer.unref();
    this.heldTimer = setInterval(() => void this.remindHeld().catch((err: unknown) => this.log.warn({ err }, "held reminder failed")), 10 * 60_000);
    this.heldTimer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.heldTimer) clearInterval(this.heldTimer);
  }

  /**
   * Plan A (Pablo 16-12): WhatsApp waiting for his authorization for more than 2 h → one reminder to his number (at most
   * one per 6-hour block), naming the kinds; a held suspension notice is called out (the suspension waits for it).
   */
  async remindHeld(now = new Date()): Promise<boolean> {
    const rows = await this.db
      .select({ templateCode: schema.messages.templateCode })
      .from(schema.messages)
      .where(and(eq(schema.messages.direction, "out"), eq(schema.messages.status, "held"), lt(schema.messages.at, new Date(now.getTime() - 2 * 3600_000))));
    if (rows.length === 0) return false;
    const kinds = new Map<string, number>();
    for (const r of rows) kinds.set(r.templateCode ?? "manual", (kinds.get(r.templateCode ?? "manual") ?? 0) + 1);
    const list = [...kinds.entries()].map(([k, n]) => `${k} (${n})`).join(", ");
    const block = `${now.toISOString().slice(0, 10)}:${Math.floor(now.getUTCHours() / 6)}`;
    await this.db.transaction((tx) =>
      this.queueInternal(
        tx,
        "whatsapp_retenidos",
        {
          count: rows.length,
          kinds: list,
          suspension: kinds.has("aviso_suspension") ? " Ojo: hay avisos de suspensión retenidos; la suspensión por mora espera ese aviso." : "",
          link: `${this.env.ERP_URL.replace(/\/$/, "")}/mensajes`,
        },
        (ch) => `whatsapp_retenidos:${block}:${ch}`,
        {},
        ["whatsapp"],
      ),
    );
    return true;
  }

  /** For code that runs outside an event handler (jobs, controllers). */
  inTransaction<T>(fn: (tx: NotifTx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /**
   * Seeds the templates of the brief (idempotent). A stored row is upgraded only to a newer version of the text and only
   * when nobody edited it (`updated_by = 'system'`, D34); a row edited in the ERP always wins. Then retires the Phase-8
   * codes (`retireTemplates`).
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
    await this.retireTemplates();
  }

  /**
   * Phase 8 (CONTRACT §8): each `RETIRED_TEMPLATES` row still below its retirement version becomes `active = false` at that
   * version, whoever edited it (an edited link notice must stop too). Only `active`, `version`, `updated_at` and
   * `updated_by` change: subject, body, `wa_template_name` and the sent `messages` stay. Idempotent; a missing row
   * (fresh database) is not created.
   */
  async retireTemplates(): Promise<number> {
    let retired = 0;
    for (const r of RETIRED_TEMPLATES) {
      const rows = await this.db
        .update(schema.templates)
        .set({ active: false, version: r.version, updatedAt: new Date(), updatedBy: "system" })
        .where(and(eq(schema.templates.code, r.code), eq(schema.templates.channel, r.channel), lt(schema.templates.version, r.version)))
        .returning({ id: schema.templates.id });
      retired += rows.length;
    }
    if (retired > 0) this.log.info({ retired }, "Phase-8 templates retired (link notices and carrier claims are Vijor NetOps's)");
    return retired;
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
        variables: input.extra ? { ...input.variables, ...input.extra } : input.variables,
        subject: subject ? render(subject, input.variables) : null,
        body: render(body, input.variables),
        status: input.failWith ? "failed" : input.hold ? "held" : "queued",
        ...(input.failWith ? { error: input.failWith } : input.hold ? { error: input.hold } : {}),
        correlation,
        dedupeKey: input.dedupeKey ?? null,
      })
      .onConflictDoNothing({ target: schema.messages.dedupeKey })
      .returning({ id: schema.messages.id });
    if (inserted[0]) {
      if (input.failWith) {
        await this.outbox.enqueue(tx, MensajeFallido, { messageId: inserted[0].id, channel: input.channel, to, error: input.failWith, correlation });
      }
      return inserted[0].id;
    }
    // a concurrent transaction committed the same dedupe key between our check and our insert
    const winner = input.dedupeKey ? await this.messageByDedupe(tx, input.dedupeKey) : undefined;
    if (!winner) throw new Error(`message ${input.templateCode} was not inserted`);
    return winner;
  }

  /**
   * Internal alert on both staff channels (`NOTIF_INTERNAL_*`, decision 10): an unset one skips that channel with a warn
   * and writes no row. Internal messages never carry an accountId.
   */
  /** Plan B (CSAT): stores a 1–5 answer to the last satisfaction question (≤ 72 h) of this number; a score ≤ 3 alerts Pablo. */
  private async csatAnswer(tx: NotifTx, from: string, text: string | null, at: Date, accountId: string | undefined, company: string | undefined): Promise<boolean> {
    const score = /^\s*([1-5])\s*[.!]?\s*$/.exec(text ?? "")?.[1];
    if (!score) return false;
    const since = new Date(at.getTime() - 72 * 3_600_000);
    const asked = await tx
      .select({ toAddr: schema.messages.toAddr, correlation: schema.messages.correlation })
      .from(schema.messages)
      .where(and(eq(schema.messages.templateCode, "encuesta_satisfaccion"), eq(schema.messages.channel, "whatsapp"), gte(schema.messages.at, since), inArray(schema.messages.status, ["sent", "delivered", "read"])))
      .orderBy(desc(schema.messages.at))
      .limit(50);
    const ticketId = asked.find((r) => samePhone(r.toAddr, from))?.correlation.ticketId;
    if (!ticketId) return false;
    const saved = await tx
      .insert(schema.csatResponses)
      .values({ ticketId, accountId: accountId ?? null, waId: from, score: Number(score), at })
      .onConflictDoNothing()
      .returning({ ticketId: schema.csatResponses.ticketId });
    if (saved.length === 0) return false; // already answered: a later "5" is an ordinary message
    await this.queue(tx, { channel: "whatsapp", to: from, templateCode: "encuesta_gracias", variables: {}, correlation: { ticketId, ...(accountId ? { accountId } : {}) }, dedupeKey: `encuesta_gracias:${ticketId}` });
    if (Number(score) <= 3) {
      await this.queueInternal(
        tx,
        "csat_bajo",
        { company: company ?? from, score: Number(score), link: ticketLink(this.env.ERP_URL, ticketId) },
        (ch) => `csat_bajo:${ticketId}:${ch}`,
        { ticketId },
        ["whatsapp"],
      );
    }
    this.log.info({ ticketId, score: Number(score) }, "satisfaction answer stored");
    return true;
  }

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

  /**
   * Pablo 17-12 (brake on welcomes): how many other accounts got a welcome (bienvenida_cliente / bienvenida_portal)
   * since `since`, held ones included.
   */
  async welcomedAccountsSince(tx: NotifTx, since: Date, exceptAccountId: string): Promise<number> {
    const [r] = await tx
      .select({ n: sql<number>`count(distinct ${schema.messages.correlation}->>'accountId')::int` })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.direction, "out"),
          inArray(schema.messages.templateCode, ["bienvenida_cliente", "bienvenida_portal"]),
          gte(schema.messages.at, since),
          sql`coalesce(${schema.messages.correlation}->>'accountId', '') <> ${exceptAccountId}`,
        ),
      );
    return r?.n ?? 0;
  }

  private async messageByDedupe(tx: NotifTx, dedupeKey: string): Promise<string | undefined> {
    const [row] = await tx.select({ id: schema.messages.id }).from(schema.messages).where(eq(schema.messages.dedupeKey, dedupeKey)).limit(1);
    return row?.id;
  }

  /** Id of the message already written under this business key (handlers that must not repeat a side effect). */
  findByDedupe(tx: NotifTx, dedupeKey: string): Promise<string | undefined> {
    return this.messageByDedupe(tx, dedupeKey);
  }

  // ── marketing suppressions (Phase 6, CONTRACT §7.3, D18) ────────────────────

  async isSuppressed(tx: NotifTx, channel: "whatsapp" | "email", address: string): Promise<boolean> {
    const [row] = await tx
      .select({ address: schema.marketingSuppressions.address })
      .from(schema.marketingSuppressions)
      .where(and(eq(schema.marketingSuppressions.channel, channel), eq(schema.marketingSuppressions.address, suppressionAddress(channel, address))))
      .limit(1);
    return !!row;
  }

  /** Opt-out: upsert guarded by `last_event_at` (an older event never overwrites a newer one). */
  async suppress(tx: NotifTx, s: { channel: "whatsapp" | "email"; address: string; source: SuppressionSource; at: Date }): Promise<void> {
    const values = { channel: s.channel, address: suppressionAddress(s.channel, s.address), source: s.source, at: s.at, lastEventAt: s.at };
    await tx
      .insert(schema.marketingSuppressions)
      .values(values)
      .onConflictDoUpdate({
        target: [schema.marketingSuppressions.tenantId, schema.marketingSuppressions.channel, schema.marketingSuppressions.address],
        set: { source: s.source, at: s.at, lastEventAt: s.at, updatedAt: new Date() },
        setWhere: lte(schema.marketingSuppressions.lastEventAt, s.at),
      });
  }

  /** Opt-in again (staff, with evidence): the suppression goes only when this event is not older than the row's last event. */
  async unsuppress(tx: NotifTx, s: { channel: "whatsapp" | "email"; address: string; at: Date }): Promise<void> {
    await tx
      .delete(schema.marketingSuppressions)
      .where(
        and(
          eq(schema.marketingSuppressions.channel, s.channel),
          eq(schema.marketingSuppressions.address, suppressionAddress(s.channel, s.address)),
          lte(schema.marketingSuppressions.lastEventAt, s.at),
        ),
      );
  }

  async countSuppressions(): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(schema.marketingSuppressions);
    return row?.n ?? 0;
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

  /**
   * One dispatch pass: sends queued messages through the adapters. Public for tests and demos; `onlyIds` limits the
   * pass to those rows (tests with stubbed adapters never touch anybody else's queued messages).
   */
  async tick(onlyIds?: string[]): Promise<number> {
    if (this.running) return 0;
    if (onlyIds && onlyIds.length === 0) return 0;
    this.running = true;
    let sent = 0;
    try {
      const rows = await this.db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.direction, "out"),
            eq(schema.messages.status, "queued"),
            lt(schema.messages.attempts, MAX_ATTEMPTS),
            ...(onlyIds ? [inArray(schema.messages.id, onlyIds)] : []),
          ),
        )
        .orderBy(schema.messages.at)
        .limit(20);
      for (const m of rows) {
        try {
          // Pablo's rule (2026-12-13): Vijor never writes first on WhatsApp without an admin's authorization in the ERP
          if (m.channel === "whatsapp" && !this.whatsapp.simulated && !this.isStaffNumber(m.toAddr) && !autoSendCode(m.templateCode)) {
            const approvedAt = ((m.variables ?? {}) as Record<string, unknown>)["waApprovedAt"];
            if (needsFirstContactApproval({ real: true, channel: m.channel, lastInboundAt: await this.lastInboundAt(m.toAddr), approvedAt, now: new Date() })) {
              await this.db.update(schema.messages).set({ status: "held", error: FIRST_CONTACT_HELD }).where(and(eq(schema.messages.id, m.id), eq(schema.messages.status, "queued")));
              this.log.info({ id: m.id, template: m.templateCode }, "whatsapp first contact held for authorization");
              continue;
            }
          }
          // Phase 6 (§6): a mercadeo message is checked again right before it leaves (an opt-out may have arrived after it was queued)
          const refusal = m.templateCode === MARKETING_TEMPLATE_CODE ? await this.db.transaction((tx) => this.marketingRefusal(tx, m)) : undefined;
          if (refusal) {
            await this.failNow(m, refusal);
            this.log.info({ id: m.id, channel: m.channel, template: m.templateCode, reason: refusal }, "mercadeo message not sent");
            continue;
          }
          // real WhatsApp (2026-11-10): free text inside Meta's 24-hour window, the approved template outside it, else refused
          const delivery = m.channel === "whatsapp" && m.templateCode !== MARKETING_TEMPLATE_CODE && !this.whatsapp.simulated ? await this.whatsappDeliveryOf(m) : undefined;
          if (delivery?.kind === "failed") {
            await this.failNow(m, delivery.reason);
            this.log.warn({ id: m.id, template: m.templateCode, reason: delivery.reason }, "whatsapp outside the 24-hour window and no Meta template; not sent");
            continue;
          }
          const r = await this.send(m, delivery);
          await this.db.transaction(async (tx) => {
            await tx.update(schema.messages).set({ status: "sent", providerId: r.providerId, sentAt: new Date(), attempts: m.attempts + 1, error: null }).where(eq(schema.messages.id, m.id));
            await this.outbox.enqueue(tx, MensajeEnviado, { messageId: m.id, channel: m.channel, to: m.toAddr, ...(m.templateCode ? { templateCode: m.templateCode } : {}), correlation: m.correlation });
          });
          sent++;
          this.log.info(
            { id: m.id, channel: m.channel, to: m.toAddr, template: m.templateCode, simulated: r.simulated, ...(delivery ? { delivery: delivery.kind, ...(delivery.kind === "template" ? { waTemplate: delivery.name } : {}) } : {}) },
            "message sent",
          );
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

  /**
   * The adapter call of one row. Mercadeo rows use their own Meta template (`variables.waTemplate`, D26) and the
   * marketing e-mail headers; every other real WhatsApp follows `delivery` (`whatsappDeliveryOf`); simulated mode and
   * e-mail send the rendered text as always.
   */
  /** O4: an e-mail whose row carries `variables.attachment` (bucket, key, filename): the file is read at send time. */
  private async sendWithFile(to: string, subject: string, body: string, file: StoredFile): Promise<SendResult> {
    if (this.email.simulated) return this.email.send(to, subject, body);
    if (!this.storage) throw new Error("storage is required to attach files");
    const content = await this.storage.get(file.bucket, file.key);
    return this.email.send(to, subject, body, undefined, [{ filename: file.filename, contentType: file.contentType, content }]);
  }

  private send(m: MessageRow, delivery?: WhatsappDelivery): Promise<SendResult> {
    const marketing = m.templateCode === MARKETING_TEMPLATE_CODE;
    const v = (m.variables ?? {}) as Record<string, unknown>;
    if (m.channel === "whatsapp") {
      if (marketing) {
        const tpl = waTemplateOf(v);
        return tpl && !this.whatsapp.simulated ? this.whatsapp.sendTemplate(m.toAddr, tpl.name, tpl.language, tpl.params) : this.whatsapp.sendText(m.toAddr, m.body);
      }
      if (delivery?.kind === "failed") return Promise.reject(new Error(delivery.reason));
      if (delivery?.kind === "template") return this.whatsapp.sendTemplate(m.toAddr, delivery.name, delivery.language, delivery.params, delivery.buttons);
      return this.whatsapp.sendText(m.toAddr, m.body);
    }
    const subject = m.subject ?? "Vijor Networks";
    const file = attachmentOf(v);
    if (file) return this.sendWithFile(m.toAddr, subject, m.body, file);
    if (!marketing) return this.email.send(m.toAddr, subject, m.body);
    const unsubscribeUrl = typeof v["unsubscribeUrl"] === "string" ? v["unsubscribeUrl"] : undefined;
    return this.email.send(m.toAddr, subject, m.body, marketingEmailHeaders(unsubscribeUrl, this.marketingReplyTo()));
  }

  /** `Reply-To` of mercadeo e-mails: NOTIF_MARKETING_REPLY_TO, else NOTIF_INTERNAL_EMAIL, else none (M5). */
  marketingReplyTo(): string | undefined {
    return this.env.NOTIF_MARKETING_REPLY_TO ?? this.env.NOTIF_INTERNAL_EMAIL;
  }

  /**
   * The real-mode WhatsApp decision of one outbound row (`src/domain/whatsapp.ts`): the 24-hour window is the last
   * inbound WhatsApp of the number in `messages` (direction `in`, `from_addr`, `at ≥ now − 24 h`); the Meta template
   * (name, registered body, parameter order) is the code definition in `TEMPLATES`, never the stored row (the
   * stored row only renders the free text). Public so the integration tests can assert the decision in simulated mode.
   */
  /** Vijor's own staff numbers (internal alerts): not customers, never held by the first-contact rule. */
  private isStaffNumber(addr: string): boolean {
    return [this.env.NOTIF_INTERNAL_WHATSAPP, this.env.NOTIF_OWNER_WHATSAPP].some((n) => !!n && samePhone(n, addr));
  }

  /** The last inbound WhatsApp of a number in the last 24 hours (undefined: none). */
  private async lastInboundAt(addr: string, now = new Date()): Promise<Date | undefined> {
    const [inbound] = await this.db
      .select({ at: schema.messages.at })
      .from(schema.messages)
      .where(and(eq(schema.messages.direction, "in"), eq(schema.messages.channel, "whatsapp"), eq(schema.messages.fromAddr, addr), gte(schema.messages.at, new Date(now.getTime() - WINDOW_24H_MS))))
      .orderBy(desc(schema.messages.at))
      .limit(1);
    return inbound?.at;
  }

  async whatsappDeliveryOf(m: Pick<MessageRow, "toAddr" | "templateCode" | "variables"> & { body?: string }, now = new Date()): Promise<WhatsappDelivery> {
    const [inbound] = await this.db
      .select({ at: schema.messages.at })
      .from(schema.messages)
      .where(and(eq(schema.messages.direction, "in"), eq(schema.messages.channel, "whatsapp"), eq(schema.messages.fromAddr, m.toAddr), gte(schema.messages.at, new Date(now.getTime() - WINDOW_24H_MS))))
      .orderBy(desc(schema.messages.at))
      .limit(1);
    const template = m.templateCode ? TEMPLATES.find((t) => t.code === m.templateCode && t.channel === "whatsapp") : undefined;
    return whatsappDelivery(template, (m.variables ?? {}) as TemplateVars, inbound?.at, now, m.body !== undefined && this.isStaffNumber(m.toAddr) ? m.body : undefined);
  }

  /**
   * Why a queued mercadeo message must not leave (undefined = send): the address opted out (`baja`), or a real WhatsApp
   * without a Meta template outside the 24-hour customer-service window (`plantilla_meta_requerida`, D26).
   */
  private async marketingRefusal(tx: NotifTx, m: MessageRow): Promise<string | undefined> {
    if (await this.isSuppressed(tx, m.channel, m.toAddr)) return SUPPRESSED;
    if (m.channel !== "whatsapp" || this.whatsapp.simulated) return undefined;
    if (waTemplateOf((m.variables ?? {}) as Record<string, unknown>)) return undefined;
    const [c] = await tx
      .select({ lastInAt: schema.conversations.lastInAt })
      .from(schema.conversations)
      .where(and(eq(schema.conversations.channel, "whatsapp"), eq(schema.conversations.waId, m.toAddr)))
      .limit(1);
    const lastIn = c?.lastInAt?.getTime();
    return lastIn !== undefined && lastIn >= Date.now() - WINDOW_24H_MS ? undefined : WA_TEMPLATE_REQUIRED;
  }

  /** Final failure without any retry (refused before sending): row `failed` + `mensaje.fallido`. */
  private async failNow(m: MessageRow, error: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.update(schema.messages).set({ status: "failed", attempts: m.attempts + 1, error }).where(and(eq(schema.messages.id, m.id), eq(schema.messages.status, "queued")));
      await this.outbox.enqueue(tx, MensajeFallido, { messageId: m.id, channel: m.channel, to: m.toAddr, error, correlation: m.correlation });
    });
  }

  // ── inbound ─────────────────────────────────────────────────────────────────

  /**
   * One message of the Microsoft 365 mailbox (EmailInbox loop). Idempotent by Internet message id (webhook_inbox
   * `email`). `skip` (ours, automatic, list) records only the claim; otherwise the message is stored as an inbound
   * e-mail row and `notificaciones.correo.recibido` goes out with the customer or open lead whose address matches.
   */
  async inboundEmail(tx: NotifTx, m: InboxMessage, skip: string | undefined): Promise<{ duplicate: boolean; published: boolean }> {
    const externalId = m.internetMessageId ?? m.id;
    const claimed = await tx
      .insert(schema.webhookInbox)
      .values({ source: "email", externalId, payload: { from: m.fromAddress, receivedAt: m.receivedAt, skip: skip ?? null } })
      .onConflictDoNothing()
      .returning({ externalId: schema.webhookInbox.externalId });
    if (claimed.length === 0) return { duplicate: true, published: false };
    const processed = () =>
      tx.update(schema.webhookInbox).set({ processedAt: new Date() }).where(and(eq(schema.webhookInbox.source, "email"), eq(schema.webhookInbox.externalId, externalId)));
    if (skip) {
      await processed();
      this.log.info({ skip }, "inbound e-mail ignored");
      return { duplicate: false, published: false };
    }
    const from = m.fromAddress.toLowerCase();
    const account = await this.matchAccountByEmail(tx, from);
    const leads = account ? [] : await tx.select().from(schema.leadRm).where(inArray(schema.leadRm.stage, ["nuevo", "visita", "cotizado", "contrato"])).orderBy(desc(schema.leadRm.updatedAt));
    const lead = leads.find((l) => l.email?.toLowerCase() === from);
    const correlation: Record<string, string> = { ...(account ? { accountId: account.accountId } : {}), ...(lead ? { leadId: lead.leadId } : {}) };
    const text = inboundText(m.text);
    const receivedAt = new Date(m.receivedAt);
    await tx.insert(schema.messages).values({
      id: uuidv7(),
      direction: "in",
      channel: "email",
      toAddr: this.env.MAIL_GRAPH_MAILBOX ?? "vijor",
      fromAddr: from,
      subject: m.subject ?? null,
      body: text || "(sin texto)",
      status: "received",
      providerId: `in:${externalId}`,
      correlation,
      at: receivedAt,
    });
    await processed();
    await this.outbox.enqueue(tx, CorreoRecibido, {
      messageId: externalId,
      from,
      ...(m.fromName ? { fromName: m.fromName.slice(0, 200) } : {}),
      ...(m.subject ? { subject: m.subject.slice(0, 500) } : {}),
      ...(text ? { text } : {}),
      receivedAt: receivedAt.toISOString(),
      ...(account ? { matchedAccountId: account.accountId } : {}),
      ...(lead ? { matchedLeadId: lead.leadId } : {}),
    });
    return { duplicate: false, published: true };
  }

  /** Customer of an inbound e-mail address: billing e-mail first, then any contact (active or suspended accounts). */
  async matchAccountByEmail(tx: NotifTx, from: string): Promise<AccountRmRow | undefined> {
    const accounts = await tx.select().from(schema.accountRm).where(inArray(schema.accountRm.status, ["activo", "suspendido"])).orderBy(desc(schema.accountRm.updatedAt));
    return accounts.find((a) => a.billingEmail?.toLowerCase() === from) ?? accounts.find((a) => contactsOf(a.contacts).some((c) => c.email?.toLowerCase() === from));
  }

  /** Idempotent by Meta message id (webhook_inbox). Matches customer/lead by phone and publishes `notificaciones.whatsapp.recibido`. */
  async inbound(tx: NotifTx, m: InboundMessage): Promise<{ duplicate: boolean }> {
    const claimed = await tx.insert(schema.webhookInbox).values({ source: "whatsapp", externalId: m.messageId, payload: m }).onConflictDoNothing().returning({ externalId: schema.webhookInbox.externalId });
    if (claimed.length === 0) return { duplicate: true };
    const from = waId(m.from);
    const account = await this.matchAccount(tx, from);
    // one number for sales and support (Pablo 16-12): a customer's open lead is looked up too
    const leads = await tx.select().from(schema.leadRm).where(inArray(schema.leadRm.stage, ["nuevo", "visita", "cotizado", "contrato"])).orderBy(desc(schema.leadRm.updatedAt));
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
    // Plan B: "1".."5" alone right after the satisfaction question is the answer (no ticket, no lead)
    if (await this.csatAnswer(tx, from, m.text ?? null, m.timestamp, account?.accountId, account?.company)) return { duplicate: false };
    // Phase 6 (D24, B1): "BAJA" / "STOP" alone → suppressed for mercadeo messages, in this same transaction
    const keyword = optOutKeyword(m.text);
    if (keyword) {
      await this.suppress(tx, { channel: "whatsapp", address: from, source: "whatsapp_palabra", at: m.timestamp });
      await this.outbox.enqueue(tx, PreferenciaCambiada, {
        messageId: m.messageId,
        channel: "whatsapp",
        address: from,
        keyword,
        optOut: true,
        forwardedToSupport: !!account,
        receivedAt: m.timestamp.toISOString(),
        ...(account ? { matchedAccountId: account.accountId } : {}),
        ...(lead ? { matchedLeadId: lead.leadId } : {}),
      });
      if (!account) {
        // a lead or an unknown number: confirmation, and no whatsapp.recibido (no lead in ventas, no ticket in mesa)
        await this.queue(tx, { channel: "whatsapp", to: from, templateCode: "baja_confirmada", variables: {}, correlation: lead ? { leadId: lead.leadId } : {}, dedupeKey: `baja_confirmada:${m.messageId}` });
        this.log.info({ messageId: m.messageId, keyword }, "whatsapp opt-out keyword from a non-customer; confirmed");
        return { duplicate: false };
      }
      // a customer: "Baja" may mean "cancel my service"; mesa opens or updates the ticket as for any message
      this.log.info({ messageId: m.messageId, keyword, accountId: account.accountId }, "whatsapp opt-out keyword from a customer; forwarded to support");
    }
    const route = account ? await this.routeOf(tx, from, conversationId, m.text ?? null, !!lead, m.timestamp) : "ventas";
    // Phase O3.5: the AI agent answers prospects and unknown numbers; plan C: also the questions of a customer Pablo
    // authorized (never a failure or an open ticket: those keep the mesa ticket flow and its reply)
    const agentOn = this.env.AGENT_MODE === "on" && !keyword && !this.isStaffNumber(from);
    const aiCustomer = agentOn && !!account && route === "soporte" && (await this.aiAnswersCustomer(tx, account.accountId, conversationId, m.text ?? null));
    if (agentOn && (!account || aiCustomer)) {
      await tx.insert(schema.agentJobs).values({ id: uuidv7(), messageId: m.messageId, waId: from, conversationId, text: m.text ?? null }).onConflictDoNothing();
    }
    if (aiCustomer) {
      this.log.info({ messageId: m.messageId, accountId: account?.accountId }, "customer question left to the AI agent (a hand-off opens the ticket)");
      return { duplicate: false };
    }
    if (account && route === "ventas") {
      // the customer answered a sales message: the lead keeps it (no ticket) and Pablo is told
      await this.queueInternal(
        tx,
        "respuesta_ventas",
        {
          company: account.company,
          name: m.profileName ?? from,
          text: (m.text ?? `[${m.mediaType ?? "media"}]`).slice(0, 300),
          link: `${this.env.ERP_URL.replace(/\/$/, "")}/mensajes?n=${from}`,
        },
        (ch) => `respuesta_ventas:${conversationId}:${m.timestamp.toISOString().slice(0, 13)}:${ch}`,
        lead ? { leadId: lead.leadId } : {},
        ["whatsapp"],
      );
      this.log.info({ messageId: m.messageId, accountId: account.accountId, leadId: lead?.leadId }, "customer message routed to sales");
    }
    await this.outbox.enqueue(tx, WhatsappRecibido, {
      messageId: m.messageId,
      conversationId,
      from,
      ...(m.profileName ? { profileName: m.profileName } : {}),
      ...(m.text ? { text: m.text } : {}),
      ...(m.mediaType ? { mediaType: m.mediaType } : {}),
      receivedAt: m.timestamp.toISOString(),
      // a sales reply of a customer travels without the account: mesa opens no ticket, ventas keeps it on the lead
      ...(account && route === "soporte" ? { matchedAccountId: account.accountId } : {}),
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

  /** Plan C: the agent answers a customer only with Pablo's permission, for a question (not a failure) without an open ticket. */
  private async aiAnswersCustomer(tx: NotifTx, accountId: string, conversationId: string, text: string | null): Promise<boolean> {
    if (!text?.trim() || looksLikeSupport(text)) return false;
    const [perm] = await tx.select({ allowed: schema.agentPermissions.allowed }).from(schema.agentPermissions).where(eq(schema.agentPermissions.accountId, accountId));
    if (!perm?.allowed) return false;
    const [conversation] = await tx.select({ openTicketId: schema.conversations.openTicketId }).from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
    return !conversation?.openTicketId;
  }

  /** Sales or support for a customer's inbound message (domain/routing.ts). */
  private async routeOf(tx: NotifTx, from: string, conversationId: string, text: string | null, openLead: boolean, now: Date): Promise<InboundRoute> {
    const [sales] = await tx
      .select({ at: schema.messages.at })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.direction, "out"),
          eq(schema.messages.channel, "whatsapp"),
          eq(schema.messages.toAddr, from),
          inArray(schema.messages.templateCode, [...SALES_CODES]),
          gte(schema.messages.at, new Date(now.getTime() - SALES_CONTEXT_DAYS * 86_400_000)),
        ),
      )
      .limit(1);
    const [conversation] = await tx.select({ openTicketId: schema.conversations.openTicketId }).from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
    return routeInbound({ customer: true, salesContext: openLead || !!sales, openTicket: !!conversation?.openTicketId, text });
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
    if (q.channel) where.push(eq(schema.messages.channel, q.channel));
    return this.db
      .select()
      .from(schema.messages)
      .where(where.length > 0 ? and(...where) : undefined)
      .orderBy(desc(schema.messages.at))
      .limit(q.limit);
  }

  /**
   * Phase O3: a staff send from the ERP through Vijor's WhatsApp (allow-listed codes only). Queued like any message:
   * inside the customer's 24-hour window it leaves; otherwise it waits for an admin's authorization (Pablo's rule).
   */
  async sendFromErp(input: { to: string; templateCode: string; variables: Record<string, string>; leadId?: string | undefined; by: string; admin?: boolean }): Promise<{ messageId: string; needsApproval: boolean }> {
    const to = waId(input.to);
    const minute = new Date().toISOString().slice(0, 16);
    // plan A (Pablo 16-12): an admin's own send from the ERP is already the authorization
    const variables = input.admin ? { ...input.variables, ...adminApproval(input.by) } : input.variables;
    const messageId = await this.db.transaction((tx) =>
      this.queue(tx, { channel: "whatsapp", to, templateCode: input.templateCode, variables, correlation: input.leadId ? { leadId: input.leadId } : {}, dedupeKey: `erp:${input.templateCode}:${input.leadId ?? to}:${minute}` }),
    );
    const needsApproval = !input.admin && !this.whatsapp.simulated && !this.isStaffNumber(to) && needsFirstContactApproval({ real: true, channel: "whatsapp", lastInboundAt: await this.lastInboundAt(to), approvedAt: undefined, now: new Date() });
    this.log.info({ messageId, template: input.templateCode, by: input.by, needsApproval }, "erp whatsapp send queued");
    return { messageId, needsApproval };
  }

  /** WhatsApp first contacts waiting for an admin (Pablo's rule), newest first. */
  listHeld() {
    return this.db
      .select()
      .from(schema.messages)
      .where(and(eq(schema.messages.direction, "out"), eq(schema.messages.status, "held")))
      .orderBy(desc(schema.messages.at))
      .limit(100);
  }

  /** An admin authorizes a held WhatsApp: back to the queue, marked so the rule lets it go. False if not held. */
  async authorizeHeld(id: string, by: string): Promise<boolean> {
    const [m] = await this.db.select().from(schema.messages).where(and(eq(schema.messages.id, id), eq(schema.messages.status, "held")));
    if (!m) return false;
    const variables = { ...((m.variables ?? {}) as Record<string, unknown>), waApprovedAt: new Date().toISOString(), waApprovedBy: by };
    const r = await this.db.update(schema.messages).set({ status: "queued", error: null, variables }).where(and(eq(schema.messages.id, id), eq(schema.messages.status, "held"))).returning({ id: schema.messages.id });
    if (r.length > 0) this.log.info({ id, by }, "held whatsapp authorized");
    return r.length > 0;
  }

  /** An admin discards a held WhatsApp: it never leaves (`failed`, `mensaje.fallido`). False if not held. */
  async discardHeld(id: string, by: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const r = await tx.update(schema.messages).set({ status: "failed", error: "descartado_por_admin" }).where(and(eq(schema.messages.id, id), eq(schema.messages.status, "held"))).returning();
      const m = r[0];
      if (!m) return false;
      await this.outbox.enqueue(tx, MensajeFallido, { messageId: m.id, channel: m.channel, to: m.toAddr, error: "descartado_por_admin", correlation: m.correlation });
      this.log.info({ id, by }, "held whatsapp discarded");
      return true;
    });
  }

  listConversations(limit = 100) {
    return this.db.query.conversations.findMany({ orderBy: [desc(schema.conversations.updatedAt)], limit, with: { messages: { orderBy: [desc(schema.messages.at)], limit: 1 } } });
  }
}
