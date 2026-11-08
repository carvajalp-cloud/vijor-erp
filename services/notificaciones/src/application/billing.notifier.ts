import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type {
  CobroFallido,
  CuentaReactivada,
  CuentaSuspendida,
  DocumentoFiscalRechazado,
  FacturaEmitida,
  FacturaPagada,
  FacturaVencida,
  MedioPagoSolicitado,
  NotaCreditoEmitida,
  PayloadOf,
  ReembolsoProcesado,
} from "@vijor/events";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";

import {
  CREDIT_NOTE_REASON_TEXT,
  DOC_LABEL,
  PAYMENT_CHANNEL_LABEL,
  SETUP_REASON_TEXT,
  accountBillingLink,
  capitalize,
  chargeText,
  dayLabel,
  firstText,
  fmtAmount,
  fmtDate,
  invoiceLink,
  isZeroAmount,
  methodText,
  nextText,
  periodText,
  refundText,
  retryText,
  testNote,
} from "../domain/templates.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";

import type { EventMeta } from "./event-meta.js";
import { type AccountRmRow, type Correlation, type NotifTx, NotifyService } from "./notify.service.js";

type Vars = Record<string, string | number>;

/** settings key of the facturacion replay cutover (P19 / N2 pattern): the new durable replays its stream once. */
export const FACTURACION_EVENTS_SINCE = "facturacion_events_since";

/** Days of the contract's prior notice of suspension (§9.2 `days`). */
const NOTICE_DAYS = 15;

/**
 * How long a customer billing event may wait for its account_rm row (clientes.cuenta.creada runs on another durable and
 * can commit after facturacion's first event for a new account). Inside this window a missing row throws
 * {@link AccountNotYetKnownError}: the transaction rolls back (inbox row included) and the kit naks with backoff
 * 2, 4, 8, 16, 32, 60, 60… s. The window must end before the durable's max_deliver (10, ~300 s): at 180 s the 8th or
 * 9th delivery falls past it and the event is skipped with a warn, never dead-lettered.
 */
export const ACCOUNT_RM_GRACE_MS = 180_000;

/** Retryable: the account's read-model row has not landed yet (see {@link ACCOUNT_RM_GRACE_MS}). */
export class AccountNotYetKnownError extends Error {
  constructor(readonly accountId: string, readonly templateCode: string) {
    super(`account_rm row ${accountId} not yet known for ${templateCode}; redelivery expected`);
    this.name = "AccountNotYetKnownError";
  }
}

/**
 * Every Phase-4 billing message (CONTRACT §7.4, §9): one public method per facturacion subject `(tx, payload, meta)`.
 * Customer messages go to `account_rm.whatsapp` and `account_rm.billing_email` with dedupe `<code>:<businessId>:<channel>`
 * and `correlation { accountId, invoiceId?, creditNoteId?, setupId?, paymentId?, suspensionId? }`; internal ones go to
 * `NOTIF_INTERNAL_*` without `accountId`, with an ERP link. Money is the event's `.amount` with thousands separators;
 * the due date is the event's Panamá `dueDate` (never `dueAt`). A missing account_rm row throws the retryable
 * {@link AccountNotYetKnownError} while the event is younger than {@link ACCOUNT_RM_GRACE_MS} (cuenta.creada race);
 * older, it logs a `warn` and returns (never to the DLQ). A missing recipient logs a `warn` and skips that channel.
 */
@Injectable()
export class BillingNotifier implements OnModuleInit {
  constructor(
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onModuleInit() {
    await this.notify.ensureCutover(FACTURACION_EVENTS_SINCE, new Date());
  }

  /** facturacion.factura.emitida → factura_emitida. */
  async onInvoiceIssued(tx: NotifTx, p: PayloadOf<typeof FacturaEmitida>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.invoiceId)) return;
    const account = await this.accountOf(tx, p.accountId, "factura_emitida", meta);
    if (!account) return;
    const methodLabel = firstText(p.charge.methodLabel) ?? (p.charge.gateway ? PAYMENT_CHANNEL_LABEL[p.charge.gateway] : PAYMENT_CHANNEL_LABEL.manual);
    // M9: a 0.00 invoice is paid at emission, nothing to charge or pay
    const charge = isZeroAmount(p.balance.amount) ? "" : chargeText(p.charge.mode, methodLabel, dayLabel(p.dueDate));
    const vars: Vars = {
      company: this.company(p.company, account),
      number: p.number,
      periodText: periodText(p.kind, p.period),
      total: fmtAmount(p.total.amount),
      link: p.link.url,
      chargeText: charge,
      testNote: testNote(p.pacSimulated),
    };
    await this.toAccount(tx, account, "factura_emitida", vars, { accountId: p.accountId, invoiceId: p.invoiceId }, `factura_emitida:${p.invoiceId}`);
  }

  /** facturacion.factura.pagada → pago_recibido. */
  async onInvoicePaid(tx: NotifTx, p: PayloadOf<typeof FacturaPagada>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.invoiceId)) return;
    const account = await this.accountOf(tx, p.accountId, "pago_recibido", meta);
    if (!account) return;
    const vars: Vars = {
      company: this.company(undefined, account),
      amount: fmtAmount(p.amount.amount),
      number: p.number,
      methodText: p.channel === "manual" ? "" : methodText(p.methodLabel ?? PAYMENT_CHANNEL_LABEL[p.channel]),
      link: p.link.url,
    };
    await this.toAccount(tx, account, "pago_recibido", vars, { accountId: p.accountId, invoiceId: p.invoiceId, paymentId: p.paymentId }, `pago_recibido:${p.invoiceId}`);
  }

  /** facturacion.cobro.fallido → cobro_fallido, only on the first attempt and on the final failure (P15). */
  async onChargeFailed(tx: NotifTx, p: PayloadOf<typeof CobroFallido>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.invoiceId)) return;
    if (p.attempt !== 1 && !p.final) return;
    const account = await this.accountOf(tx, p.accountId, "cobro_fallido", meta);
    if (!account) return;
    const vars: Vars = {
      company: this.company(undefined, account),
      number: p.number,
      amount: fmtAmount(p.amount.amount),
      methodLabel: firstText(p.methodLabel) ?? PAYMENT_CHANNEL_LABEL[p.gateway],
      nextText: nextText(p.final, p.nextAttemptAt),
      link: p.link.url,
    };
    await this.toAccount(tx, account, "cobro_fallido", vars, { accountId: p.accountId, invoiceId: p.invoiceId, paymentId: p.paymentId }, `cobro_fallido:${p.paymentId}`);
  }

  /**
   * facturacion.factura.vencida: days 3 and 7 → factura_vencida; day 15 with a service in force → aviso_suspension (the
   * contract's prior notice; its correlation carries `invoiceId`, facturacion counts its `mensaje.enviado`); day 15
   * without a service in force → factura_vencida (15) + internal cobro_sin_servicio, never a suspension notice (§17 H7).
   */
  async onInvoiceOverdue(tx: NotifTx, p: PayloadOf<typeof FacturaVencida>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.invoiceId)) return;
    const account = await this.accountOf(tx, p.accountId, "factura_vencida", meta);
    const company = this.company(undefined, account);
    const correlation: Correlation = { accountId: p.accountId, invoiceId: p.invoiceId };
    const balance = fmtAmount(p.balance.amount);
    const notice = p.daysOverdue === 15 && p.serviceInForce;
    if (notice && p.suspensionAt) {
      if (!account) return;
      const vars: Vars = { company, number: p.number, days: NOTICE_DAYS, balance, suspensionDate: fmtDate(p.suspensionAt), link: p.link.url };
      await this.toAccount(tx, account, "aviso_suspension", vars, correlation, `aviso_suspension:${p.invoiceId}`);
      return;
    }
    if (notice) this.log.warn({ invoiceId: p.invoiceId }, "day-15 step with a service in force but no suspensionAt; plain reminder sent");
    if (account) {
      const vars: Vars = { company, number: p.number, dueDate: dayLabel(p.dueDate), balance, link: p.link.url };
      await this.toAccount(tx, account, "factura_vencida", vars, correlation, `factura_vencida:${p.invoiceId}:${p.daysOverdue}`);
    }
    if (p.daysOverdue === 15 && !p.serviceInForce) {
      await this.notify.queueInternal(
        tx,
        "cobro_sin_servicio",
        { number: p.number, company, balance, link: invoiceLink(this.env.ERP_URL, p.invoiceId) },
        (ch) => `cobro_sin_servicio:${p.invoiceId}:${ch}`,
        { invoiceId: p.invoiceId },
      );
    }
  }

  /** facturacion.cuenta.suspendida → cuenta_suspendida (customer) + cuenta_suspendida_interna. */
  async onAccountSuspended(tx: NotifTx, p: PayloadOf<typeof CuentaSuspendida>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.suspensionId)) return;
    const account = await this.accountOf(tx, p.accountId, "cuenta_suspendida", meta);
    const company = this.company(undefined, account);
    const balance = fmtAmount(p.balance.amount);
    if (account) {
      await this.toAccount(tx, account, "cuenta_suspendida", { company, balance, link: p.link.url }, { accountId: p.accountId, suspensionId: p.suspensionId }, `cuenta_suspendida:${p.suspensionId}`);
    }
    await this.notify.queueInternal(
      tx,
      "cuenta_suspendida_interna",
      { company, balance, invoices: p.invoices.map((i) => i.number).join(", "), link: accountBillingLink(this.env.ERP_URL, p.accountId) },
      (ch) => `cuenta_suspendida_interna:${p.suspensionId}:${ch}`,
      { suspensionId: p.suspensionId },
    );
  }

  /** facturacion.cuenta.reactivada (payment or admin) → cuenta_reactivada. */
  async onAccountReactivated(tx: NotifTx, p: PayloadOf<typeof CuentaReactivada>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.suspensionId)) return;
    const account = await this.accountOf(tx, p.accountId, "cuenta_reactivada", meta);
    if (!account) return;
    await this.toAccount(tx, account, "cuenta_reactivada", { company: this.company(undefined, account) }, { accountId: p.accountId, suspensionId: p.suspensionId }, `cuenta_reactivada:${p.suspensionId}`);
  }

  /** facturacion.nota_credito.emitida → nota_credito_emitida; a manual refund also → internal reembolso_manual (F8.3). */
  async onCreditNoteIssued(tx: NotifTx, p: PayloadOf<typeof NotaCreditoEmitida>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.creditNoteId)) return;
    const account = await this.accountOf(tx, p.accountId, "nota_credito_emitida", meta);
    const company = this.company(undefined, account);
    const refund = p.refund ? { amount: p.refund.amount.amount, status: p.refund.status, methodLabel: firstText(p.refund.methodLabel) ?? PAYMENT_CHANNEL_LABEL[p.refund.channel] } : undefined;
    if (account) {
      const vars: Vars = {
        company,
        number: p.number,
        total: fmtAmount(p.total.amount),
        invoiceNumber: p.invoiceNumber,
        reasonText: CREDIT_NOTE_REASON_TEXT[p.reason],
        refundText: refundText(refund),
        link: p.link.url,
      };
      await this.toAccount(tx, account, "nota_credito_emitida", vars, { accountId: p.accountId, invoiceId: p.invoiceId, creditNoteId: p.creditNoteId }, `nota_credito_emitida:${p.creditNoteId}`);
    }
    if (refund?.status === "manual" && !isZeroAmount(refund.amount)) {
      await this.notify.queueInternal(
        tx,
        "reembolso_manual",
        { amount: fmtAmount(refund.amount), company, number: p.number, link: invoiceLink(this.env.ERP_URL, p.invoiceId) },
        (ch) => `reembolso_manual:${p.creditNoteId}:${ch}`,
        { invoiceId: p.invoiceId, creditNoteId: p.creditNoteId },
      );
    }
  }

  /** facturacion.medio_pago.solicitado → medio_pago_solicitud (card or ACH only, §17 B4). */
  async onPaymentMethodRequested(tx: NotifTx, p: PayloadOf<typeof MedioPagoSolicitado>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.setupId)) return;
    const account = await this.accountOf(tx, p.accountId, "medio_pago_solicitud", meta);
    if (!account) return;
    const vars: Vars = { company: this.company(undefined, account), reasonText: SETUP_REASON_TEXT[p.reason], link: p.link.url, expires: fmtDate(p.expiresAt) };
    await this.toAccount(tx, account, "medio_pago_solicitud", vars, { accountId: p.accountId, setupId: p.setupId }, `medio_pago_solicitud:${p.setupId}`);
  }

  /** facturacion.documento_fiscal.rechazado → internal documento_fiscal_rechazado (once per document and code). */
  async onFiscalDocumentRejected(tx: NotifTx, p: PayloadOf<typeof DocumentoFiscalRechazado>, meta: EventMeta): Promise<void> {
    if (await this.beforeCutover(tx, meta, p.docId)) return;
    const company = firstText(p.company) ?? this.company(undefined, await this.notify.account(tx, p.accountId));
    const label = DOC_LABEL[p.docKind];
    const invoice = p.docKind === "factura";
    await this.notify.queueInternal(
      tx,
      "documento_fiscal_rechazado",
      {
        docLabel: label,
        docLabelCap: capitalize(label),
        number: p.number,
        company,
        code: p.code,
        message: p.message,
        retryText: retryText(p.retryable),
        link: invoice ? invoiceLink(this.env.ERP_URL, p.docId) : accountBillingLink(this.env.ERP_URL, p.accountId),
      },
      (ch) => `documento_fiscal_rechazado:${p.docId}:${p.code}:${ch}`,
      invoice ? { invoiceId: p.docId } : { creditNoteId: p.docId },
    );
  }

  /** facturacion.reembolso.procesado: only `rechazado` → internal reembolso_fallido; other outcomes send nothing (§17 M6). */
  async onRefundProcessed(tx: NotifTx, p: PayloadOf<typeof ReembolsoProcesado>, meta: EventMeta): Promise<void> {
    if (p.status !== "rechazado") return;
    if (await this.beforeCutover(tx, meta, p.refundId)) return;
    const company = firstText(p.company) ?? this.company(undefined, await this.notify.account(tx, p.accountId));
    await this.notify.queueInternal(
      tx,
      "reembolso_fallido",
      { amount: fmtAmount(p.amount.amount), company, number: p.creditNoteNumber, error: firstText(p.error) ?? "sin detalle de la pasarela", link: accountBillingLink(this.env.ERP_URL, p.accountId) },
      (ch) => `reembolso_fallido:${p.refundId}:${ch}`,
      { creditNoteId: p.creditNoteId, paymentId: p.paymentId },
    );
  }

  // ── helpers ─────────────────────────────────────────────────────────────────

  /**
   * The account's read-model row. Missing and the event is recent → throw (retry until clientes.cuenta.creada lands);
   * missing past {@link ACCOUNT_RM_GRACE_MS} → warn and undefined (customer message skipped).
   */
  private async accountOf(tx: NotifTx, accountId: string, templateCode: string, meta: EventMeta): Promise<AccountRmRow | undefined> {
    const account = await this.notify.account(tx, accountId);
    if (account) return account;
    const age = Date.now() - Date.parse(meta.occurredAt);
    if (Number.isFinite(age) && age < ACCOUNT_RM_GRACE_MS) {
      this.log.info({ accountId, template: templateCode, ageMs: age }, "billing message for an account not yet in account_rm; retrying");
      throw new AccountNotYetKnownError(accountId, templateCode);
    }
    this.log.warn({ accountId, template: templateCode }, "billing message for an account without account_rm row; customer message skipped");
    return undefined;
  }

  private company(given: string | undefined, account: AccountRmRow | undefined): string {
    return firstText(given, account?.company) ?? "cliente";
  }

  /** The account's WhatsApp and billing e-mail; a missing one is skipped with a warn. Dedupe `<base>:<channel>`. */
  private async toAccount(tx: NotifTx, account: AccountRmRow, templateCode: string, variables: Vars, correlation: Correlation, dedupeBase: string): Promise<void> {
    if (account.whatsapp) await this.notify.queue(tx, { channel: "whatsapp", to: account.whatsapp, templateCode, variables, correlation, dedupeKey: `${dedupeBase}:whatsapp` });
    else this.log.warn({ accountId: account.accountId, template: templateCode, channel: "whatsapp" }, "account without WhatsApp; channel skipped");
    if (account.billingEmail) await this.notify.queue(tx, { channel: "email", to: account.billingEmail, templateCode, variables, correlation, dedupeKey: `${dedupeBase}:email` });
    else this.log.warn({ accountId: account.accountId, template: templateCode, channel: "email" }, "account without billing e-mail; channel skipped");
  }

  /** Events older than this service's first boot with the facturacion consumer are skipped (the new durable replays once). */
  private async beforeCutover(tx: NotifTx, meta: EventMeta, ref: string): Promise<boolean> {
    const since = await this.notify.cutover(tx, FACTURACION_EVENTS_SINCE);
    if (!since || Date.parse(meta.occurredAt) >= since.getTime()) return false;
    this.log.info({ occurredAt: meta.occurredAt, ref }, "pre-cutover facturacion event skipped");
    return true;
  }
}
