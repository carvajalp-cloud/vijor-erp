import { Inject, Injectable } from "@nestjs/common";
import { CuentaReactivada, CuentaSuspendida, FacturaVencida, type MensajeEnviado, type PayloadOf } from "@vijor/events";
import { type AuthUser, DB, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, asc, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type DunningStep, canReactivate, dunningSchedule, noticeComplete, suspensionDue } from "../domain/dunning.js";
import { dueDateOf, isoDatePa } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { SubscriptionsService } from "./subscriptions.service.js";
import {
  type EventMeta,
  type FactDb,
  type FactTx,
  type FacturacionEnv,
  type Scope,
  accountLock,
  actorOf,
  fail,
  inScope,
  links,
  m,
  sumMoney,
  usd,
} from "./support.js";

type InvoiceRow = typeof schema.invoices.$inferSelect;
type Channels = { whatsapp?: { at: string; source: "enviado" | "constancia"; note?: string } | undefined; email?: { at: string; source: "enviado" | "constancia"; note?: string } | undefined };

const STEP_DAYS: Record<DunningStep, 3 | 7 | 15> = { recordatorio_3: 3, recordatorio_7: 7, aviso_15: 15 };

/**
 * F5 (sweep stages 5–6): reminders on overdue day 3, 7 and 15 (the contract's prior notice when a service is in
 * force), suspension after the day-15 notice was sent on both channels ≥ 48 h earlier (§17 M7/H7), reactivation
 * when no invoice is overdue 15 days or more (P16, §17 M10).
 */
@Injectable()
export class DunningService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(SubscriptionsService) private readonly subs: SubscriptionsService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private overdueOpen(now: Date, scope: Scope) {
    return this.db
      .select()
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.status, "emitida"),
          gt(schema.invoices.balance, "0.00"),
          eq(schema.invoices.dunningPaused, false),
          lte(schema.invoices.dueAt, now),
          inScope(schema.invoices.accountId, scope),
        ),
      );
  }

  /** Stage 5: due steps inserted once (`unique(invoice_id, step)`); after a gap only the latest step is announced. */
  async dunning(now: Date, scope: Scope): Promise<number> {
    let sent = 0;
    for (const inv of await this.overdueOpen(now, scope)) {
      try {
        sent += await this.db.transaction((tx) => this.dunInvoice(tx, inv.id, now));
      } catch (err) {
        this.log.error({ err, invoiceId: inv.id }, "dunning step failed; retried on the next sweep");
      }
    }
    return sent;
  }

  async dunInvoice(tx: FactTx, invoiceId: string, now: Date): Promise<number> {
    const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId)).for("update");
    if (!inv || inv.status !== "emitida" || !gtZero(inv.balance) || inv.dunningPaused) return 0;
    const schedule = dunningSchedule(inv.dueAt, this.env.DUNNING_SUSPEND_DAY);
    const due = schedule.filter((s): s is { step: DunningStep; at: Date } => s.step !== "suspension" && s.at.getTime() <= now.getTime());
    if (due.length === 0) return 0;
    const inserted = await tx
      .insert(schema.dunningSteps)
      .values(due.map((s) => ({ id: uuidv7(), invoiceId: inv.id, step: s.step, dueAt: s.at, doneAt: now })))
      .onConflictDoNothing()
      .returning();
    const latest = inserted.sort((a, b) => b.dueAt.getTime() - a.dueAt.getTime())[0];
    if (!latest) return 0;
    const days = STEP_DAYS[latest.step];
    const serviceInForce = await this.subs.serviceInForce(tx, inv.accountId, now);
    const suspension = schedule.find((s) => s.step === "suspension");
    await this.outbox.enqueue(
      tx,
      FacturaVencida,
      {
        invoiceId: inv.id,
        number: inv.number,
        accountId: inv.accountId,
        total: usd(m(inv.total)),
        balance: usd(m(inv.balance)),
        dueAt: inv.dueAt.toISOString(),
        dueDate: isoDatePa(dueDateOf(inv.dueAt)),
        daysOverdue: days,
        serviceInForce,
        ...(days === 15 && serviceInForce && suspension ? { suspensionAt: suspension.at.toISOString() } : {}),
        link: links.invoice(this.env, inv.id, inv.publicToken),
      },
      { correlationId: inv.correlationId, actor: { kind: "system" } },
    );
    return 1;
  }

  /** F5.2 / §17 M7: `notificaciones.mensaje.enviado` of `aviso_suspension` → the channel's delivery instant. */
  async onMessageSent(tx: FactTx, p: PayloadOf<typeof MensajeEnviado>, meta: EventMeta): Promise<boolean> {
    if (p.templateCode !== "aviso_suspension" || !p.correlation.invoiceId) return false;
    if (p.channel !== "whatsapp" && p.channel !== "email") return false;
    return this.recordChannel(tx, p.correlation.invoiceId, p.channel, { at: meta.occurredAt, source: "enviado" });
  }

  private async recordChannel(tx: FactTx, invoiceId: string, channel: "whatsapp" | "email", entry: { at: string; source: "enviado" | "constancia"; note?: string }): Promise<boolean> {
    const [step] = await tx
      .select()
      .from(schema.dunningSteps)
      .where(and(eq(schema.dunningSteps.invoiceId, invoiceId), eq(schema.dunningSteps.step, "aviso_15")))
      .for("update");
    if (!step) return false;
    const channels = { ...((step.noticeChannels ?? {}) as Channels) };
    if (channels[channel]) return false;
    channels[channel] = entry;
    const complete = noticeComplete(channels);
    const last = [channels.whatsapp?.at, channels.email?.at].filter((x): x is string => !!x).sort().at(-1);
    await tx
      .update(schema.dunningSteps)
      .set({ noticeChannels: channels, ...(complete && !step.noticeSentAt && last ? { noticeSentAt: new Date(last) } : {}) })
      .where(eq(schema.dunningSteps.id, step.id));
    return true;
  }

  /** `POST /invoices/:id/dunning/notice-evidence` (staff evidence for a channel whose message failed). */
  async noticeEvidence(invoiceId: string, x: { channel: "whatsapp" | "email"; note: string }, user: AuthUser | undefined, now = new Date()) {
    return this.db.transaction(async (tx) => {
      const [step] = await tx
        .select()
        .from(schema.dunningSteps)
        .where(and(eq(schema.dunningSteps.invoiceId, invoiceId), eq(schema.dunningSteps.step, "aviso_15")));
      if (!step) throw fail.conflict("sin_aviso");
      await this.recordChannel(tx, invoiceId, x.channel, { at: now.toISOString(), source: "constancia", note: `${x.note} (${user?.name ?? user?.sub ?? "sistema"})` });
      const [after] = await tx.select().from(schema.dunningSteps).where(eq(schema.dunningSteps.id, step.id));
      return { step: "aviso_15", noticeChannels: after?.noticeChannels ?? {}, noticeSentAt: after?.noticeSentAt?.toISOString() ?? null };
    });
  }

  /** `PUT /invoices/:id/dunning {paused, reason}` — a disputed invoice. */
  async setPaused(invoiceId: string, paused: boolean, reason: string | undefined, user: AuthUser | undefined, now = new Date()) {
    return this.db.transaction(async (tx) => {
      const [inv] = await tx
        .update(schema.invoices)
        .set({ dunningPaused: paused, dunningPauseReason: paused ? (reason ?? null) : null, updatedAt: new Date(), updatedBy: user?.sub ?? "system" })
        .where(eq(schema.invoices.id, invoiceId))
        .returning();
      if (!inv) throw fail.notFound("No encontramos esa factura.");
      if (paused) await this.reevaluate(tx, inv.accountId, now);
      return { invoiceId: inv.id, dunningPaused: inv.dunningPaused, dunningPauseReason: inv.dunningPauseReason };
    });
  }

  private async openSuspension(tx: FactTx, accountId: string) {
    const [s] = await tx
      .select()
      .from(schema.suspensions)
      .where(and(eq(schema.suspensions.accountId, accountId), isNull(schema.suspensions.liftedAt)));
    return s;
  }

  private async unpaid(tx: FactTx, accountId: string): Promise<InvoiceRow[]> {
    return tx
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.accountId, accountId), eq(schema.invoices.status, "emitida"), gt(schema.invoices.balance, "0.00")))
      .orderBy(asc(schema.invoices.dueAt));
  }

  /** Stage 6a: `suspensionDue` for any invoice of an account not already suspended → one open suspension. */
  async suspendDue(now: Date, scope: Scope): Promise<number> {
    const candidates = new Set((await this.overdueOpen(now, scope)).map((i) => i.accountId));
    let n = 0;
    for (const accountId of candidates) {
      try {
        if (await this.db.transaction((tx) => this.suspendAccount(tx, accountId, now))) n++;
      } catch (err) {
        this.log.error({ err, accountId }, "suspension check failed");
      }
    }
    return n;
  }

  async suspendAccount(tx: FactTx, accountId: string, now: Date): Promise<boolean> {
    await accountLock(tx, accountId);
    if (await this.openSuspension(tx, accountId)) return false;
    const open = await this.unpaid(tx, accountId);
    if (open.length === 0) return false;
    const steps = await tx
      .select()
      .from(schema.dunningSteps)
      .where(and(inArray(schema.dunningSteps.invoiceId, open.map((i) => i.id)), eq(schema.dunningSteps.step, "aviso_15")));
    const serviceInForce = await this.subs.serviceInForce(tx, accountId, now);
    const due = open.some((inv) =>
      suspensionDue({
        balance: m(inv.balance),
        dueAt: inv.dueAt,
        now,
        suspendDay: this.env.DUNNING_SUSPEND_DAY,
        noticeSentAt: steps.find((s) => s.invoiceId === inv.id)?.noticeSentAt ?? null,
        minNoticeHours: this.env.SUSPEND_NOTICE_MIN_HOURS,
        accountSuspended: false,
        paused: inv.dunningPaused,
        serviceInForce,
      }),
    );
    if (!due) return false;
    const id = uuidv7();
    const correlationId = uuidv7();
    await tx.insert(schema.suspensions).values({ id, accountId, reason: "mora", invoiceIds: open.map((i) => i.id), suspendedAt: now, correlationId, createdBy: "system", updatedBy: "system" });
    const oldest = open[0];
    if (!oldest) return false;
    await this.outbox.enqueue(
      tx,
      CuentaSuspendida,
      {
        accountId,
        suspensionId: id,
        reason: "mora",
        balance: usd(sumMoney(open.map((i) => m(i.balance)))),
        invoices: open.map((i) => ({ invoiceId: i.id, number: i.number, balance: usd(m(i.balance)) })),
        suspendedAt: now.toISOString(),
        link: links.invoice(this.env, oldest.id, oldest.publicToken),
      },
      { correlationId, actor: { kind: "system" } },
    );
    return true;
  }

  /** F5.4: after any balance change — no invoice overdue ≥ 15 days (paused ones never block) → lift the suspension. */
  async reevaluate(tx: FactTx, accountId: string, now: Date): Promise<boolean> {
    const s = await this.openSuspension(tx, accountId);
    if (!s) return false;
    const open = await this.unpaid(tx, accountId);
    if (!canReactivate(open.map((i) => ({ balance: m(i.balance), dueAt: i.dueAt, paused: i.dunningPaused })), now)) return false;
    await this.lift(tx, s, "pago", null, now);
    return true;
  }

  private async lift(tx: FactTx, s: typeof schema.suspensions.$inferSelect, reason: "pago" | "manual", by: string | null, now: Date): Promise<void> {
    await tx
      .update(schema.suspensions)
      .set({ liftedAt: now, liftedReason: reason, liftedBy: by, updatedAt: new Date() })
      .where(eq(schema.suspensions.id, s.id));
    await this.outbox.enqueue(
      tx,
      CuentaReactivada,
      { accountId: s.accountId, suspensionId: s.id, reason, reactivatedAt: now.toISOString() },
      { correlationId: s.correlationId, actor: reason === "manual" && by ? { kind: "user", id: by } : { kind: "system" } },
    );
  }

  /** Stage 6b: open suspensions re-evaluated (a paused invoice, a payment recorded elsewhere). */
  async reactivateDue(now: Date, scope: Scope): Promise<number> {
    const rows = await this.db
      .select()
      .from(schema.suspensions)
      .where(and(isNull(schema.suspensions.liftedAt), inScope(schema.suspensions.accountId, scope)));
    let n = 0;
    for (const s of rows) if (await this.db.transaction((tx) => this.reevaluate(tx, s.accountId, now))) n++;
    return n;
  }

  /** `POST /accounts/:id/reactivate {reason}` (admin). */
  async manualReactivate(accountId: string, reason: string, user: AuthUser | undefined, now = new Date()) {
    return this.db.transaction(async (tx) => {
      const s = await this.openSuspension(tx, accountId);
      if (!s) throw fail.conflict("sin_suspension");
      const actor = actorOf(user);
      await this.lift(tx, s, "manual", actor.kind === "user" ? actor.id : "admin", now);
      this.log.info({ accountId, reason }, "suspension lifted by an admin");
      return { accountId, suspensionId: s.id, reactivatedAt: now.toISOString() };
    });
  }
}

const gtZero = (x: string) => m(x) !== "0.00" && !m(x).startsWith("-");
