import { Inject, Injectable } from "@nestjs/common";
import { CobroFallido, FacturaPagada, PagoRegistrado, ReembolsoProcesado } from "@vijor/events";
import { type AuthUser, DB, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { nextChargeAt, pendingExpired } from "../domain/dunning.js";
import { type FeeConfig, estimatedFee, itbmsWithheld, maxWithholding } from "../domain/fees.js";
import * as schema from "../infrastructure/db/index.js";
import {
  type ChargeOutcome,
  type GatewayName,
  type GatewayNotification,
  PAYMENT_GATEWAYS,
  type PaymentGateway,
  SimulatedGateway,
  type SimBehaviour,
  parseSimSessionRef,
} from "../infrastructure/payments/index.js";

import { DunningService } from "./dunning.service.js";
import { MethodsService } from "./methods.service.js";
import {
  HOUR,
  type FactDb,
  type FactTx,
  type FacturacionEnv,
  type Scope,
  assertBillingEnabled,
  fail,
  gt,
  inScope,
  isPositive,
  links,
  m,
  max,
  min,
  sub,
  sumMoney,
  tokenMatches,
  unsupportedGateway,
  usd,
} from "./support.js";

type InvoiceRow = typeof schema.invoices.$inferSelect;
type PaymentRow = typeof schema.payments.$inferSelect;
type CreditNoteRow = typeof schema.creditNotes.$inferSelect;
type RefundRow = typeof schema.refunds.$inferSelect;

const LEASE_MS = 2 * 60_000;
/** Simulated ACH settles 24 h after the attempt (as of the run's `now`, §6.1). */
const SIM_ACH_SETTLE_MS = 24 * HOUR;
/** P15: four automatic attempts per method. */
const MAX_ATTEMPTS = 4;

export interface RefundSummary {
  amount: string;
  channel: "tarjeta" | "ach" | "yappy" | "manual";
  status: "pendiente" | "aprobado" | "manual";
  methodLabel?: string | undefined;
}

/**
 * Charges, page payments, manual payments, credit-note application and refunds (F4, F8.3, F10.2, F11, §17 H3/M6/M15).
 * Every gateway call happens outside a database transaction: the payment row is committed first (idempotency key),
 * the outcome is written in a second transaction.
 */
@Injectable()
export class PaymentsService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: Map<GatewayName, PaymentGateway>,
    @Inject(MethodsService) private readonly methods: MethodsService,
    @Inject(DunningService) private readonly dunning: DunningService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private feeConfig(itbmsRate: string): FeeConfig {
    const e = this.env;
    return {
      cardPercent: e.CARD_FEE_PERCENT,
      cardFixed: e.CARD_FEE_FIXED,
      cardItbmsWithholding: e.CARD_ITBMS_WITHHOLDING,
      yappyPercent: e.YAPPY_FEE_PERCENT,
      yappyMin: e.YAPPY_FEE_MIN,
      yappyCap: e.YAPPY_FEE_CAP,
      achFixed: e.ACH_FEE_FIXED,
      itbmsRate,
    };
  }

  // ── automatic charges (stage 4) ────────────────────────────────────────────

  async chargeDue(now: Date, scope: Scope): Promise<number> {
    const rows = await this.db
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.status, "emitida"),
          sql`${schema.invoices.balance} > 0`,
          lte(schema.invoices.nextChargeAt, now),
          eq(schema.invoices.dunningPaused, false),
          inScope(schema.invoices.accountId, scope),
        ),
      );
    let n = 0;
    for (const r of rows) {
      try {
        if (await this.chargeOne(r.id, now)) n++;
      } catch (err) {
        this.log.error({ err, invoiceId: r.id }, "charge attempt failed; retried on the next sweep");
      }
    }
    return n;
  }

  /** F4.1–F4.2 for one invoice: claim, insert `pendiente`, commit, call the gateway, write the outcome. */
  async chargeOne(invoiceId: string, now: Date): Promise<PaymentRow | null> {
    const claimed = await this.db.transaction(async (tx) => {
      const [inv] = await tx
        .update(schema.invoices)
        .set({ leaseUntil: new Date(Date.now() + LEASE_MS) })
        .where(and(eq(schema.invoices.id, invoiceId), or(isNull(schema.invoices.leaseUntil), lt(schema.invoices.leaseUntil, new Date()))))
        .returning();
      if (!inv || inv.status !== "emitida" || !isPositive(m(inv.balance)) || inv.dunningPaused || !inv.nextChargeAt || inv.nextChargeAt.getTime() > now.getTime()) {
        if (inv) await tx.update(schema.invoices).set({ leaseUntil: null }).where(eq(schema.invoices.id, invoiceId));
        return null;
      }
      const pending = await tx.select({ id: schema.payments.id }).from(schema.payments).where(and(eq(schema.payments.invoiceId, inv.id), eq(schema.payments.status, "pendiente")));
      const method = await this.methods.defaultMethod(tx, inv.accountId);
      if (pending.length > 0 || !method) {
        await tx.update(schema.invoices).set({ leaseUntil: null, ...(method ? {} : { nextChargeAt: null }) }).where(eq(schema.invoices.id, inv.id));
        return null;
      }
      const cycle = (await this.cycleAttempts(tx, inv.id, method.id)) + 1;
      if (cycle > MAX_ATTEMPTS) {
        await tx.update(schema.invoices).set({ leaseUntil: null, nextChargeAt: null }).where(eq(schema.invoices.id, inv.id));
        return null;
      }
      const attempt = inv.chargeAttempts + 1;
      const [payment] = await tx
        .insert(schema.payments)
        .values({
          id: uuidv7(),
          invoiceId: inv.id,
          accountId: inv.accountId,
          methodId: method.id,
          channel: method.gateway,
          kind: "automatico",
          attempt,
          idempotencyKey: `charge:${inv.id}:${attempt}`,
          status: "pendiente",
          amount: m(inv.balance),
          requestedAt: now,
          createdBy: "system",
          updatedBy: "system",
        })
        .returning();
      await tx
        .update(schema.invoices)
        .set({ chargeAttempts: attempt, firstChargeAt: inv.firstChargeAt ?? now, nextChargeAt: null, leaseUntil: null, updatedAt: new Date() })
        .where(eq(schema.invoices.id, inv.id));
      return payment ? { inv, payment, method, cycle } : null;
    });
    if (!claimed) return null;
    const { inv, payment, method, cycle } = claimed;
    const gw = this.gateways.get(method.gateway);
    let outcome: ChargeOutcome;
    try {
      if (!gw) throw new Error(`gateway ${method.gateway} not available`);
      const customer = await this.methods.customerOf(this.db, inv.accountId);
      outcome = await gw.charge({
        idempotencyKey: payment.idempotencyKey,
        tokenRef: method.tokenRef,
        amount: m(payment.amount),
        currency: "USD",
        description: `Factura ${inv.number}`,
        invoiceNumber: inv.number,
        attempt: cycle,
        customer,
      });
    } catch (err) {
      this.log.error({ err, invoiceId: inv.id }, "gateway charge call failed");
      outcome = { status: "rechazado", code: "error_pasarela", message: err instanceof Error ? err.message.slice(0, 200) : "error de la pasarela", methodInvalid: false };
    }
    await this.db.transaction((tx) => this.applyOutcome(tx, payment.id, outcome, now));
    const [after] = await this.db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    return after ?? payment;
  }

  /** Automatic attempts of an invoice with one method (a new method starts a new cycle, §17 H1a). */
  private async cycleAttempts(tx: FactTx, invoiceId: string, methodId: string): Promise<number> {
    const rows = await tx
      .select({ id: schema.payments.id })
      .from(schema.payments)
      .where(and(eq(schema.payments.invoiceId, invoiceId), eq(schema.payments.methodId, methodId), eq(schema.payments.kind, "automatico")));
    return rows.length;
  }

  /** Writes a gateway outcome on a `pendiente` payment (charge result, getStatus, webhook, simulator). Idempotent. */
  async applyOutcome(tx: FactTx, paymentId: string, outcome: ChargeOutcome, at: Date): Promise<void> {
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, paymentId)).for("update");
    if (!p || p.status !== "pendiente") return;
    if (outcome.status === "pendiente") {
      await tx.update(schema.payments).set({ gatewayRef: outcome.gatewayRef, updatedAt: new Date() }).where(eq(schema.payments.id, p.id));
      return;
    }
    if (outcome.status === "aprobado") {
      await tx.update(schema.payments).set({ gatewayRef: outcome.gatewayRef, updatedAt: new Date() }).where(eq(schema.payments.id, p.id));
      await this.applyApproved(tx, { ...p, gatewayRef: outcome.gatewayRef }, at);
      return;
    }
    await this.applyRejected(tx, p, { code: outcome.code, message: outcome.message, methodInvalid: outcome.methodInvalid, gatewayRef: outcome.gatewayRef ?? p.gatewayRef }, at);
  }

  private async applyRejected(tx: FactTx, p: PaymentRow, r: { code: string; message: string; methodInvalid: boolean; gatewayRef: string | null | undefined }, at: Date): Promise<void> {
    await tx
      .update(schema.payments)
      .set({ status: "rechazado", errorCode: r.code, errorMessage: r.message.slice(0, 300), methodInvalid: r.methodInvalid, gatewayRef: r.gatewayRef ?? null, settledAt: at, updatedAt: new Date() })
      .where(eq(schema.payments.id, p.id));
    if (p.kind !== "automatico" || !p.methodId) return; // a page payment simply ends: the customer can pay again
    const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, p.invoiceId));
    const [method] = await tx.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.id, p.methodId));
    if (!inv || !method) return;
    const cycle = await this.cycleAttempts(tx, inv.id, method.id);
    const next = cycle >= MAX_ATTEMPTS ? null : nextChargeAt(inv.firstChargeAt ?? p.requestedAt, cycle);
    const final = next === null;
    await tx.update(schema.invoices).set({ nextChargeAt: next, updatedAt: new Date() }).where(eq(schema.invoices.id, inv.id));
    await this.outbox.enqueue(
      tx,
      CobroFallido,
      {
        invoiceId: inv.id,
        number: inv.number,
        accountId: inv.accountId,
        paymentId: p.id,
        gateway: method.gateway,
        attempt: cycle,
        amount: usd(m(p.amount)),
        reason: r.message.slice(0, 200) || r.code,
        ...(next ? { nextAttemptAt: next.toISOString() } : {}),
        final,
        methodLabel: method.label,
        link: links.invoice(this.env, inv.id, inv.publicToken),
      },
      { correlationId: inv.correlationId, actor: { kind: "system" } },
    );
    if (final) {
      if (r.methodInvalid) await this.methods.markFailed(tx, method.id);
      await this.methods.ensureSetup(tx, inv.accountId, "fallo", at, inv.correlationId);
    }
  }

  /** Common path of every approved payment: balance, status, fee, withholding, events, reactivation. */
  async applyApproved(tx: FactTx, p: PaymentRow, at: Date): Promise<InvoiceRow | null> {
    const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, p.invoiceId)).for("update");
    if (!inv) return null;
    const amount = m(p.amount);
    const balanceAfter = max(sub(m(inv.balance), amount), "0.00");
    const closes = balanceAfter === "0.00";
    const fee = p.kind === "retencion" || p.channel === "manual" ? "0.00" : estimatedFee(p.channel, amount, this.feeConfig(inv.itbmsRate));
    const withheld = p.channel === "tarjeta" && closes ? itbmsWithheld("tarjeta", m(inv.itbms), this.env.CARD_ITBMS_WITHHOLDING) : "0.00";
    await tx
      .update(schema.payments)
      .set({ status: "aprobado", settledAt: at, feeEstimated: fee, itbmsWithheld: withheld, updatedAt: new Date() })
      .where(eq(schema.payments.id, p.id));
    const status = closes && inv.status === "emitida" ? "pagada" : inv.status;
    const [updated] = await tx
      .update(schema.invoices)
      .set({ balance: balanceAfter, status, ...(closes ? { nextChargeAt: null } : {}), updatedAt: new Date() })
      .where(eq(schema.invoices.id, inv.id))
      .returning();
    const method = p.methodId ? (await tx.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.id, p.methodId)))[0] : undefined;
    await this.outbox.enqueue(
      tx,
      PagoRegistrado,
      {
        paymentId: p.id,
        invoiceId: inv.id,
        invoiceNumber: inv.number,
        accountId: inv.accountId,
        channel: p.channel,
        kind: p.kind,
        amount: usd(amount),
        feeEstimated: usd(fee),
        itbmsWithheld: usd(withheld),
        balanceAfter: usd(balanceAfter),
        partial: !closes,
        ...(p.reference ? { reference: p.reference.slice(0, 80) } : {}),
        paidAt: at.toISOString(),
      },
      { correlationId: inv.correlationId, actor: { kind: "system" } },
    );
    if (closes && inv.status === "emitida") {
      await this.outbox.enqueue(
        tx,
        FacturaPagada,
        {
          invoiceId: inv.id,
          number: inv.number,
          accountId: inv.accountId,
          paymentId: p.id,
          channel: p.channel,
          amount: usd(m(inv.total)),
          paidAt: at.toISOString(),
          ...(method ? { methodLabel: method.label } : p.channel === "yappy" ? { methodLabel: "Yappy" } : {}),
          link: links.invoice(this.env, inv.id, inv.publicToken),
        },
        { correlationId: inv.correlationId, actor: { kind: "system" } },
      );
    }
    await this.dunning.reevaluate(tx, inv.accountId, at);
    return updated ?? inv;
  }

  // ── pending payments (stage 4, §17 H3) ─────────────────────────────────────

  async settlePending(now: Date, scope: Scope): Promise<number> {
    const rows = await this.db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.status, "pendiente"), inArray(schema.payments.channel, ["ach", "yappy", "tarjeta"]), inScope(schema.payments.accountId, scope)));
    let n = 0;
    for (const p of rows) {
      const gw = this.gateways.get(p.channel as GatewayName);
      if (!gw) continue;
      const timeout = p.channel === "yappy" ? this.env.PENDING_TIMEOUT_HOURS_YAPPY : this.env.PENDING_TIMEOUT_HOURS_ACH;
      const expired = pendingExpired(p.requestedAt, now, timeout);
      const simSettle = gw.simulated && p.channel === "ach" && now.getTime() - p.requestedAt.getTime() >= SIM_ACH_SETTLE_MS;
      if (!expired && !simSettle) continue;
      if (!p.gatewayRef) {
        if (expired) await this.db.transaction((tx) => this.timeout(tx, p.id, now));
        continue;
      }
      let outcome: ChargeOutcome;
      try {
        outcome = await gw.getStatus({ gatewayRef: p.gatewayRef, idempotencyKey: p.idempotencyKey });
      } catch (err) {
        this.log.warn({ err, paymentId: p.id }, "getStatus failed");
        continue;
      }
      await this.db.transaction(async (tx) => {
        if (outcome.status === "pendiente") {
          if (expired) await this.timeout(tx, p.id, now);
        } else {
          await this.applyOutcome(tx, p.id, outcome, now);
        }
      });
      n++;
    }
    return n;
  }

  /** §17 H3: still no final answer past the timeout → rejected `sin_respuesta`, the retry schedule continues. */
  private async timeout(tx: FactTx, paymentId: string, now: Date): Promise<void> {
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, paymentId)).for("update");
    if (!p || p.status !== "pendiente") return;
    await this.applyRejected(tx, p, { code: "sin_respuesta", message: "La pasarela no respondió a tiempo", methodInvalid: false, gatewayRef: p.gatewayRef }, now);
  }

  // ── page payments (F10.2) and webhooks (F11) ───────────────────────────────

  async loadPublicInvoice(tx: FactDb | FactTx, id: string, token: string | undefined): Promise<InvoiceRow> {
    const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, id));
    if (!inv || !tokenMatches(token, inv.publicToken) || inv.status === "borrador" || inv.status === "rechazada") throw fail.notFound("No encontramos esta factura.");
    return inv;
  }

  /** `POST /public/invoices/:id/pay {gateway}` (Yappy or tarjeta, pay-now). */
  async startPagePayment(id: string, token: string | undefined, gateway: "tarjeta" | "yappy", now = new Date()) {
    assertBillingEnabled(this.env);
    const inv = await this.loadPublicInvoice(this.db, id, token);
    if (inv.status !== "emitida" || !isPositive(m(inv.balance))) throw fail.conflict("factura_sin_saldo");
    const gw = this.gateways.get(gateway);
    if (!gw) throw fail.badRequest("pasarela_no_disponible");
    const pending = await this.db
      .select({ id: schema.payments.id })
      .from(schema.payments)
      .where(and(eq(schema.payments.invoiceId, inv.id), eq(schema.payments.status, "pendiente"), eq(schema.payments.kind, "automatico")));
    if (pending.length > 0) throw fail.conflict("cobro_en_curso");
    const customer = await this.methods.customerOf(this.db, inv.accountId);
    const paymentId = uuidv7();
    const session = await gw.startPayment({
      paymentId,
      amount: m(inv.balance),
      description: `Factura ${inv.number}`,
      invoiceNumber: inv.number,
      customer,
      returnUrl: `${links.invoice(this.env, inv.id, inv.publicToken).url}&estado=volver`,
    }).catch(unsupportedGateway);
    await this.db.insert(schema.payments).values({
      id: paymentId,
      invoiceId: inv.id,
      accountId: inv.accountId,
      channel: gateway,
      kind: "pagina",
      attempt: 0,
      idempotencyKey: `pay:${inv.id}:${session.sessionRef}`,
      status: "pendiente",
      amount: m(inv.balance),
      sessionRef: session.sessionRef,
      requestedAt: now,
      createdBy: "cliente",
      updatedBy: "cliente",
    });
    return gw.simulated ? { sessionId: session.sessionRef, mode: "simulated" as const } : { sessionId: session.sessionRef, mode: "real" as const, redirectUrl: session.redirectUrl };
  }

  /** F11: a `pago` notification (webhook or simulator) on the payment it names. */
  async applyPaymentNotification(tx: FactTx, n: Extract<GatewayNotification, { kind: "pago" }>, at: Date): Promise<boolean> {
    const [p] = n.sessionRef
      ? await tx.select().from(schema.payments).where(eq(schema.payments.sessionRef, n.sessionRef))
      : await tx.select().from(schema.payments).where(eq(schema.payments.gatewayRef, n.gatewayRef));
    if (!p || p.status !== "pendiente") return false;
    const outcome: ChargeOutcome =
      n.status === "aprobado"
        ? { status: "aprobado", gatewayRef: n.gatewayRef }
        : { status: "rechazado", gatewayRef: n.gatewayRef, code: n.code ?? "rechazado", message: n.message ?? "Pago rechazado", methodInvalid: false };
    await this.applyOutcome(tx, p.id, outcome, at);
    return true;
  }

  /** F11: a `reembolso` notification. */
  async applyRefundNotification(tx: FactTx, n: Extract<GatewayNotification, { kind: "reembolso" }>, at: Date): Promise<boolean> {
    const [r] = await tx.select().from(schema.refunds).where(eq(schema.refunds.gatewayRef, n.gatewayRef));
    if (!r || r.status !== "pendiente") return false;
    await this.finishRefund(tx, r, n.status, n.status === "rechazado" ? "Reembolso rechazado por la pasarela" : null, at);
    return true;
  }

  /** Any notification of a gateway (webhook controller). */
  async applyNotification(tx: FactTx, n: GatewayNotification, at: Date): Promise<boolean> {
    if (n.kind === "pago") return this.applyPaymentNotification(tx, n, at);
    if (n.kind === "reembolso") return this.applyRefundNotification(tx, n, at);
    return (await this.methods.applySetupResult(tx, n, at)) !== null;
  }

  /**
   * `POST /dev/pagos/sessions/:sessionId/complete` (dev/test, not PAYMENTS_MODE=real): the simulated provider's answer,
   * applied through the same methods as the webhook; every timestamp it writes uses `at` (§17 H2).
   */
  async completeSimulatedSession(sessionId: string, x: { outcome: "aprobado" | "rechazado"; behaviour?: SimBehaviour | undefined; at?: Date | undefined }) {
    const session = parseSimSessionRef(sessionId);
    const gw = session ? this.gateways.get(session.gateway) : undefined;
    if (!session || !(gw instanceof SimulatedGateway)) throw fail.notFound("No encontramos esa sesión de prueba.");
    const n = gw.completeSession({ sessionRef: sessionId, outcome: x.outcome, behaviour: x.behaviour });
    const at = x.at ?? new Date();
    const applied = await this.db.transaction(async (tx) => {
      const claimed = await tx
        .insert(schema.webhookInbox)
        .values({ source: `pagos:${session.gateway}`, externalId: n.externalId, payload: n, receivedAt: new Date() })
        .onConflictDoNothing()
        .returning({ id: schema.webhookInbox.externalId });
      if (claimed.length === 0) return false;
      const ok = await this.applyNotification(tx, n, at);
      await tx
        .update(schema.webhookInbox)
        .set({ processedAt: new Date() })
        .where(and(eq(schema.webhookInbox.source, `pagos:${session.gateway}`), eq(schema.webhookInbox.externalId, n.externalId)));
      return ok;
    });
    return { sessionId, kind: n.kind, status: n.status, applied };
  }

  // ── manual payments (§7.1, §17 M15) ────────────────────────────────────────

  async manualPayment(
    invoiceId: string,
    body: { amount: string; paidAt: string; reference: string; channel: "transferencia" | "efectivo" | "otro"; withholdingAmount?: string | undefined; withholdingCertificate?: string | undefined },
    user: AuthUser | undefined,
  ) {
    return this.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId)).for("update");
      if (!inv) throw fail.notFound("No encontramos esa factura.");
      if (inv.status !== "emitida" || !isPositive(m(inv.balance))) throw fail.conflict("factura_sin_saldo");
      const amount = m(body.amount);
      const withholding = m(body.withholdingAmount ?? "0.00");
      if (!isPositive(amount) || withholding.startsWith("-") || gt(sumMoney([amount, withholding]), m(inv.balance))) throw fail.badRequest("monto_invalido");
      if (isPositive(withholding)) {
        const prior = await tx
          .select({ amount: schema.payments.amount })
          .from(schema.payments)
          .where(and(eq(schema.payments.invoiceId, inv.id), eq(schema.payments.kind, "retencion"), eq(schema.payments.status, "aprobado")));
        if (gt(withholding, maxWithholding(m(inv.itbms), sumMoney(prior.map((r) => m(r.amount)))))) throw fail.badRequest("retencion_invalida");
      }
      const paidAt = new Date(body.paidAt);
      const by = user?.sub ?? "system";
      const rows: PaymentRow[] = [];
      const insert = async (kind: "manual" | "retencion", value: string, reference: string) => {
        const id = uuidv7();
        const [p] = await tx
          .insert(schema.payments)
          .values({
            id,
            invoiceId: inv.id,
            accountId: inv.accountId,
            channel: "manual",
            kind,
            attempt: 0,
            idempotencyKey: `manual:${inv.id}:${id}`,
            status: "pendiente",
            amount: value,
            reference,
            requestedAt: paidAt,
            createdBy: by,
            updatedBy: by,
          })
          .returning();
        if (p) {
          await this.applyApproved(tx, p, paidAt);
          rows.push(p);
        }
      };
      if (isPositive(withholding)) await insert("retencion", withholding, `Certificado ${body.withholdingCertificate ?? ""}`.trim().slice(0, 80));
      await insert("manual", amount, `${body.channel}: ${body.reference}`.slice(0, 80));
      const [after] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, inv.id));
      return { payments: rows.map((p) => ({ id: p.id, kind: p.kind, amount: m(p.amount), reference: p.reference })), balance: m(after?.balance), status: after?.status ?? inv.status };
    });
  }

  /** `POST /invoices/:id/charge` (WB): next_charge_at = now. */
  async chargeNow(invoiceId: string, now = new Date()) {
    assertBillingEnabled(this.env);
    return this.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId)).for("update");
      if (!inv) throw fail.notFound("No encontramos esa factura.");
      if (inv.status !== "emitida" || !isPositive(m(inv.balance))) throw fail.conflict("factura_sin_saldo");
      if (!(await this.methods.defaultMethod(tx, inv.accountId))) throw fail.conflict("sin_medio_pago");
      const pending = await tx.select({ id: schema.payments.id }).from(schema.payments).where(and(eq(schema.payments.invoiceId, inv.id), eq(schema.payments.status, "pendiente")));
      if (pending.length > 0) throw fail.conflict("cobro_en_curso");
      await tx.update(schema.invoices).set({ nextChargeAt: now, updatedAt: new Date() }).where(eq(schema.invoices.id, inv.id));
      return { queued: true };
    });
  }

  // ── credit notes and refunds (F8.3) ────────────────────────────────────────

  /**
   * At emission of a credit note: the invoice balance goes down first; the paid share is refunded through the
   * gateway of the approved payment(s), newest first; manual payments → refund `manual` (internal alert via
   * notificaciones). Returns the refund summary for `nota_credito.emitida`.
   */
  async applyCreditNote(tx: FactTx, cn: CreditNoteRow, now: Date): Promise<RefundSummary | null> {
    const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, cn.invoiceId)).for("update");
    if (!inv) return null;
    const total = m(cn.total);
    const balance = m(inv.balance);
    const absorbed = min(balance, total);
    const newBalance = sub(balance, absorbed);
    let refundable = sub(total, absorbed);
    const creditedTotals = await tx
      .select({ total: schema.creditNotes.total })
      .from(schema.creditNotes)
      .where(and(eq(schema.creditNotes.invoiceId, inv.id), eq(schema.creditNotes.status, "emitida"), ne(schema.creditNotes.id, cn.id)));
    const allCredited = sumMoney([...creditedTotals.map((r) => m(r.total)), total]);
    const status = !gt(m(inv.total), allCredited) ? "acreditada" : newBalance === "0.00" && inv.status === "emitida" ? "pagada" : inv.status;
    await tx
      .update(schema.invoices)
      .set({ balance: newBalance, status, ...(newBalance === "0.00" ? { nextChargeAt: null } : {}), updatedAt: new Date() })
      .where(eq(schema.invoices.id, inv.id));

    let summary: RefundSummary | null = null;
    if (isPositive(refundable)) {
      const paid = await tx
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.invoiceId, inv.id), eq(schema.payments.status, "aprobado"), ne(schema.payments.kind, "retencion")))
        .orderBy(desc(schema.payments.settledAt));
      let refunded = "0.00";
      for (const p of paid) {
        if (!isPositive(refundable)) break;
        const prior = await tx.select({ amount: schema.refunds.amount }).from(schema.refunds).where(and(eq(schema.refunds.paymentId, p.id), ne(schema.refunds.status, "rechazado")));
        const avail = sub(m(p.amount), sumMoney(prior.map((r) => m(r.amount))));
        if (!isPositive(avail)) continue;
        const amount = min(avail, refundable);
        const manual = p.channel === "manual";
        const [r] = await tx
          .insert(schema.refunds)
          .values({ id: uuidv7(), creditNoteId: cn.id, paymentId: p.id, idempotencyKey: `refund:${cn.id}:${p.id}`, amount, status: manual ? "manual" : "pendiente", createdBy: "system", updatedBy: "system" })
          .onConflictDoNothing()
          .returning();
        if (!r) continue;
        refundable = sub(refundable, amount);
        refunded = sumMoney([refunded, amount]);
        const method = p.methodId ? (await tx.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.id, p.methodId)))[0] : undefined;
        summary ??= { amount: "0.00", channel: p.channel, status: manual ? "manual" : "pendiente", ...(method ? { methodLabel: method.label } : {}) };
        if (manual) {
          summary.status = "manual";
          await this.enqueueRefund(tx, r, cn, p, "manual", null, now);
        }
      }
      if (summary) summary.amount = refunded;
    }
    await this.dunning.reevaluate(tx, inv.accountId, now);
    return summary;
  }

  /** Stage 8: gateway refunds `pendiente` → provider → final state + `reembolso.procesado`. */
  async refundsDue(now: Date, scope: Scope): Promise<number> {
    const rows = await this.db
      .select({ r: schema.refunds, p: schema.payments })
      .from(schema.refunds)
      .innerJoin(schema.payments, eq(schema.payments.id, schema.refunds.paymentId))
      .where(and(eq(schema.refunds.status, "pendiente"), or(isNull(schema.refunds.leaseUntil), lt(schema.refunds.leaseUntil, new Date())), inScope(schema.payments.accountId, scope)));
    let n = 0;
    for (const { r, p } of rows) {
      const gw = this.gateways.get(p.channel as GatewayName);
      if (!gw || !p.gatewayRef) {
        await this.db.transaction((tx) => this.finishRefund(tx, r, "rechazado", "Sin referencia de la pasarela", now));
        continue;
      }
      await this.db.update(schema.refunds).set({ leaseUntil: new Date(Date.now() + LEASE_MS) }).where(eq(schema.refunds.id, r.id));
      let result: Awaited<ReturnType<PaymentGateway["refund"]>>;
      try {
        result = await gw.refund({ idempotencyKey: r.idempotencyKey, gatewayRef: p.gatewayRef, amount: m(r.amount) });
      } catch (err) {
        this.log.warn({ err, refundId: r.id }, "refund call failed; retried on the next sweep");
        continue;
      }
      await this.db.transaction(async (tx) => {
        if (result.status === "pendiente") {
          await tx.update(schema.refunds).set({ gatewayRef: result.gatewayRef ?? null, leaseUntil: null }).where(eq(schema.refunds.id, r.id));
          return;
        }
        await tx.update(schema.refunds).set({ gatewayRef: result.gatewayRef ?? null }).where(eq(schema.refunds.id, r.id));
        await this.finishRefund(tx, r, result.status, result.message ?? null, now);
      });
      n++;
    }
    return n;
  }

  private async finishRefund(tx: FactTx, r: RefundRow, status: "aprobado" | "rechazado", error: string | null, at: Date): Promise<void> {
    const [row] = await tx
      .update(schema.refunds)
      .set({ status, error: error?.slice(0, 300) ?? null, leaseUntil: null, updatedAt: new Date() })
      .where(and(eq(schema.refunds.id, r.id), eq(schema.refunds.status, "pendiente")))
      .returning();
    if (!row) return;
    const [cn] = await tx.select().from(schema.creditNotes).where(eq(schema.creditNotes.id, r.creditNoteId));
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, r.paymentId));
    if (cn && p) await this.enqueueRefund(tx, row, cn, p, status, error, at);
  }

  private async enqueueRefund(tx: FactTx, r: RefundRow, cn: CreditNoteRow, p: PaymentRow, status: "aprobado" | "rechazado" | "manual", error: string | null, at: Date): Promise<void> {
    const [acc] = await tx.select({ company: schema.accountRm.company }).from(schema.accountRm).where(eq(schema.accountRm.accountId, cn.accountId));
    await this.outbox.enqueue(
      tx,
      ReembolsoProcesado,
      {
        refundId: r.id,
        creditNoteId: cn.id,
        creditNoteNumber: cn.number,
        paymentId: p.id,
        accountId: cn.accountId,
        ...(acc ? { company: acc.company } : {}),
        channel: p.channel,
        amount: usd(m(r.amount)),
        status,
        ...(error ? { error: error.slice(0, 300) } : {}),
        at: at.toISOString(),
      },
      { correlationId: cn.correlationId, actor: { kind: "system" } },
    );
  }
}
