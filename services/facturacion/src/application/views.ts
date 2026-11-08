import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { type SQL, and, desc, eq, gt, inArray, isNull, lte } from "drizzle-orm";

import { dunningSchedule, overdueDays } from "../domain/dunning.js";
import { maxWithholding } from "../domain/fees.js";
import { dueDateOf, isoDatePa } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";
import { type GatewayName, PAYMENT_GATEWAYS, type PaymentGateway } from "../infrastructure/payments/index.js";

import { MethodsService } from "./methods.service.js";
import { SettingsService } from "./settings.service.js";
import { SlaService } from "./sla.service.js";
import { type FactDb, type FacturacionEnv, fail, iso, isPositive, links, m, sumMoney, usd } from "./support.js";

type InvoiceRow = typeof schema.invoices.$inferSelect;

/** Read side of the HTTP API (§7.1): staff views (ERP) and the customer's tokenized views (site). */
@Injectable()
export class ViewsService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: Map<GatewayName, PaymentGateway>,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(MethodsService) private readonly methods: MethodsService,
    @Inject(SlaService) private readonly sla: SlaService,
  ) {}

  async status() {
    const [rule] = await this.db
      .select()
      .from(schema.discountRuleRm)
      .where(eq(schema.discountRuleRm.kind, "combo_internet"))
      .orderBy(desc(schema.discountRuleRm.lastEventAt))
      .limit(1);
    return {
      envName: this.env.ENV_NAME,
      billingEnabled: this.env.BILLING_ENABLED,
      paymentsMode: this.env.PAYMENTS_MODE,
      pacMode: this.env.PAC_MODE,
      gateways: [...this.gateways.keys()],
      pullGateways: this.methods.pullGateways(),
      countedUsersBilling: this.env.BILLING_COUNTED_USERS,
      eventsSince: (await this.settings.eventsSince(this.db)).toISOString(),
      lastSweepAt: await this.settings.lastSweepAt(),
      comboRule: rule ? { percent: m(rule.percent), active: rule.active } : null,
    };
  }

  private invoiceItem(inv: InvoiceRow, company: string | undefined, now: Date) {
    const open = inv.status === "emitida" && m(inv.balance) !== "0.00";
    return {
      id: inv.id,
      number: inv.number,
      fiscalNumber: inv.fiscalNumber,
      accountId: inv.accountId,
      company: company ?? null,
      kind: inv.kind,
      period: inv.period,
      status: inv.status,
      subtotal: m(inv.subtotal),
      discount: m(inv.discount),
      itbms: m(inv.itbms),
      total: m(inv.total),
      balance: m(inv.balance),
      issuedAt: inv.issuedAt.toISOString(),
      dueAt: inv.dueAt.toISOString(),
      dueDate: isoDatePa(dueDateOf(inv.dueAt)),
      overdueDays: open ? overdueDays(inv.dueAt, now) : 0,
      pacSimulated: inv.pacSimulated,
      pacStatus: inv.pacStatus,
      cufe: inv.cufe,
      firstInvoice: inv.firstInvoice,
      dunningPaused: inv.dunningPaused,
    };
  }

  private async companies(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.select({ id: schema.accountRm.accountId, company: schema.accountRm.company }).from(schema.accountRm).where(inArray(schema.accountRm.accountId, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r.company]));
  }

  async listInvoices(q: { accountId?: string | undefined; status?: InvoiceRow["status"] | undefined; period?: string | undefined; overdue?: boolean | undefined; limit: number }, now = new Date()) {
    const conds: (SQL | undefined)[] = [
      q.accountId ? eq(schema.invoices.accountId, q.accountId) : undefined,
      q.status ? eq(schema.invoices.status, q.status) : undefined,
      q.period ? eq(schema.invoices.period, q.period) : undefined,
      ...(q.overdue ? [eq(schema.invoices.status, "emitida" as const), gt(schema.invoices.balance, "0.00"), lte(schema.invoices.dueAt, now)] : []),
    ];
    const rows = await this.db
      .select()
      .from(schema.invoices)
      .where(and(...conds))
      .orderBy(desc(schema.invoices.issuedAt))
      .limit(q.limit);
    const names = await this.companies(rows.map((r) => r.accountId));
    const items = rows.map((r) => this.invoiceItem(r, names.get(r.accountId), now));
    if (!q.overdue || rows.length === 0) return items;
    // Cobranza: the dunning state of each overdue invoice
    const steps = await this.db.select().from(schema.dunningSteps).where(inArray(schema.dunningSteps.invoiceId, rows.map((r) => r.id)));
    const suspended = await this.db
      .select({ accountId: schema.suspensions.accountId })
      .from(schema.suspensions)
      .where(and(isNull(schema.suspensions.liftedAt), inArray(schema.suspensions.accountId, rows.map((r) => r.accountId))));
    const susp = new Set(suspended.map((s) => s.accountId));
    return items.map((it, i) => {
      const inv = rows[i];
      const mine = steps.filter((s) => s.invoiceId === it.id);
      const done = new Set(mine.map((s) => s.step));
      const next = inv ? dunningSchedule(inv.dueAt, this.env.DUNNING_SUSPEND_DAY).find((s) => s.step === "suspension" || !done.has(s.step)) : undefined;
      const notice = mine.find((s) => s.step === "aviso_15");
      return {
        ...it,
        dunning: {
          steps: mine.map((s) => s.step),
          nextStep: next ? { step: next.step, at: next.at.toISOString() } : null,
          noticeSentAt: iso(notice?.noticeSentAt),
          noticeChannels: notice?.noticeChannels ?? {},
        },
        accountSuspended: susp.has(it.accountId),
      };
    });
  }

  async invoiceDetail(id: string, now = new Date()) {
    const [inv] = await this.db.select().from(schema.invoices).where(eq(schema.invoices.id, id));
    if (!inv) throw fail.notFound("No encontramos esa factura.");
    const names = await this.companies([inv.accountId]);
    const lines = await this.db.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, id)).orderBy(schema.invoiceLines.createdAt, schema.invoiceLines.ref);
    const payments = await this.db.select().from(schema.payments).where(eq(schema.payments.invoiceId, id)).orderBy(desc(schema.payments.requestedAt));
    const notes = await this.db.select().from(schema.creditNotes).where(eq(schema.creditNotes.invoiceId, id)).orderBy(schema.creditNotes.issuedAt);
    const steps = await this.db.select().from(schema.dunningSteps).where(eq(schema.dunningSteps.invoiceId, id)).orderBy(schema.dunningSteps.dueAt);
    const attempts = await this.db.select().from(schema.pacAttempts).where(eq(schema.pacAttempts.docId, id)).orderBy(schema.pacAttempts.at);
    return {
      ...this.invoiceItem(inv, names.get(inv.accountId), now),
      itbmsRate: inv.itbmsRate,
      taxable: m(inv.taxable),
      guaranteeUntil: iso(inv.guaranteeUntil),
      lines: lines.map(lineView),
      pac: { status: inv.pacStatus, cufe: inv.cufe, fiscalNumber: inv.fiscalNumber, protocol: inv.pacProtocol, qrUrl: inv.qrUrl, simulated: inv.pacSimulated, error: inv.pacError, attempts: attempts.map((a) => ({ attempt: a.attempt, outcome: a.outcome, code: a.code, message: a.message, at: a.at.toISOString() })) },
      charge: { attempts: inv.chargeAttempts, firstChargeAt: iso(inv.firstChargeAt), nextChargeAt: iso(inv.nextChargeAt) },
      dunningPauseReason: inv.dunningPauseReason,
      payments: payments.map((p) => ({
        id: p.id,
        channel: p.channel,
        kind: p.kind,
        attempt: p.attempt,
        status: p.status,
        amount: m(p.amount),
        feeEstimated: m(p.feeEstimated),
        itbmsWithheld: m(p.itbmsWithheld),
        reference: p.reference,
        errorCode: p.errorCode,
        errorMessage: p.errorMessage,
        requestedAt: p.requestedAt.toISOString(),
        settledAt: iso(p.settledAt),
      })),
      creditNotes: notes.map(noteView),
      dunningSteps: steps.map((s) => ({ step: s.step, dueAt: s.dueAt.toISOString(), doneAt: s.doneAt.toISOString(), noticeChannels: s.noticeChannels, noticeSentAt: iso(s.noticeSentAt) })),
      pdfReady: !!inv.pdfKey,
      publicUrl: links.invoice(this.env, inv.id, inv.publicToken).url,
      // §17 M15: what a withholding agent may still keep (the ERP shows it before a 400 `retencion_invalida`)
      maxWithholding: maxWithholding(m(inv.itbms), sumMoney(payments.filter((p) => p.kind === "retencion" && p.status === "aprobado").map((p) => m(p.amount)))),
    };
  }

  async creditNotes(accountId: string | undefined) {
    const rows = await this.db
      .select()
      .from(schema.creditNotes)
      .where(accountId ? eq(schema.creditNotes.accountId, accountId) : undefined)
      .orderBy(desc(schema.creditNotes.issuedAt))
      .limit(200);
    const invNumbers = rows.length
      ? await this.db.select({ id: schema.invoices.id, number: schema.invoices.number }).from(schema.invoices).where(inArray(schema.invoices.id, rows.map((r) => r.invoiceId)))
      : [];
    const names = await this.companies(rows.map((r) => r.accountId));
    return rows.map((r) => ({ ...noteView(r), invoiceNumber: invNumbers.find((i) => i.id === r.invoiceId)?.number ?? null, company: names.get(r.accountId) ?? null }));
  }

  /** `GET /accounts/:accountId/billing` (RB). */
  async accountBilling(accountId: string, now = new Date()) {
    const [account] = await this.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    const subs = await this.db.query.subscriptions.findMany({ where: eq(schema.subscriptions.accountId, accountId), with: { components: true }, orderBy: desc(schema.subscriptions.startAt) });
    const [suspension] = await this.db
      .select()
      .from(schema.suspensions)
      .where(and(eq(schema.suspensions.accountId, accountId), isNull(schema.suspensions.liftedAt)));
    const open = await this.db
      .select({ balance: schema.invoices.balance })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.accountId, accountId), eq(schema.invoices.status, "emitida")));
    const { methods, setups } = await this.methods.listForAccount(this.db, accountId);
    const slaExit = await this.sla.exitWindow(this.db, accountId, now);
    return {
      account: account ? { accountId, company: account.company, ruc: account.ruc, dv: account.dv, billingEmail: account.billingEmail, whatsapp: account.whatsapp, status: account.status } : null,
      suspension: suspension ? { id: suspension.id, suspendedAt: suspension.suspendedAt.toISOString() } : null,
      balance: sumMoney(open.map((o) => m(o.balance))),
      subscriptions: subs.map((s) => ({
        id: s.id,
        salesContractId: s.salesContractId,
        contractNumber: s.contractNumber,
        templateVersion: s.templateVersion,
        status: s.status,
        warning: s.warning,
        startAt: s.startAt.toISOString(),
        initialEndAt: s.initialEndAt.toISOString(),
        endAt: s.endAt.toISOString(),
        renewedCount: s.renewedCount,
        termMonths: s.termMonths,
        itbmsRate: s.itbmsRate,
        comboPercent: s.comboPercent,
        signedMonthlyTotal: s.signedMonthlyTotal,
        installationValue: s.installationValue,
        installationWaived: s.installationWaived,
        priceTerms: s.priceTerms,
        termination: s.termination,
        components: s.components.map((c) => ({
          id: c.id,
          contractId: c.contractId,
          kind: c.kind,
          planCode: c.planCode,
          planName: c.planName,
          contractUsers: c.contractUsers,
          sites: c.sites,
          startAt: c.startAt.toISOString(),
          effectiveEndAt: iso(c.effectiveEndAt),
          status: c.status,
          exit: c.exit,
          cancelledAt: iso(c.cancelledAt),
        })),
      })),
      methods: methods.map((x) => ({ id: x.id, gateway: x.gateway, label: x.label, status: x.status, isDefault: x.isDefault, simulated: x.simulated, createdAt: x.createdAt.toISOString() })),
      openSetups: setups
        .filter((x) => x.expiresAt.getTime() > now.getTime())
        .map((x) => ({ id: x.id, reason: x.reason, expiresAt: x.expiresAt.toISOString(), url: links.setup(this.env, x.id, x.publicToken).url })),
      slaExit: { eligible: slaExit.eligible, count90: slaExit.count90, until: iso(slaExit.until) },
    };
  }

  /** `GET /public/invoices/:id?token=` — the customer view (no internal ids beyond the invoice id). */
  async publicInvoice(inv: InvoiceRow, now = new Date()) {
    const [a] = await this.db.select({ company: schema.accountRm.company }).from(schema.accountRm).where(eq(schema.accountRm.accountId, inv.accountId));
    const lines = await this.db.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, inv.id)).orderBy(schema.invoiceLines.createdAt, schema.invoiceLines.ref);
    const notes = await this.db.select().from(schema.creditNotes).where(and(eq(schema.creditNotes.invoiceId, inv.id), eq(schema.creditNotes.status, "emitida")));
    const [pending] = await this.db
      .select({ id: schema.payments.id })
      .from(schema.payments)
      .where(and(eq(schema.payments.invoiceId, inv.id), eq(schema.payments.status, "pendiente")))
      .limit(1);
    const [lastPage] = await this.db
      .select({ status: schema.payments.status })
      .from(schema.payments)
      .where(and(eq(schema.payments.invoiceId, inv.id), eq(schema.payments.kind, "pagina")))
      .orderBy(desc(schema.payments.requestedAt))
      .limit(1);
    const open = inv.status === "emitida" && m(inv.balance) !== "0.00";
    const days = open ? overdueDays(inv.dueAt, now) : 0;
    return {
      id: inv.id,
      number: inv.number,
      fiscalNumber: inv.fiscalNumber,
      company: a?.company ?? null,
      kind: inv.kind,
      period: inv.period,
      status: open && days > 0 ? "vencida" : inv.status,
      lines: lines.map((l) => ({ description: l.description, qty: l.qty, unitPrice: m(l.unitPrice), amount: m(l.amount) })),
      subtotal: m(inv.subtotal),
      discount: m(inv.discount),
      itbmsRate: inv.itbmsRate,
      itbms: m(inv.itbms),
      total: m(inv.total),
      balance: m(inv.balance),
      issuedAt: inv.issuedAt.toISOString(),
      dueAt: inv.dueAt.toISOString(),
      dueDate: isoDatePa(dueDateOf(inv.dueAt)),
      cufe: inv.cufe,
      qrUrl: inv.qrUrl,
      pacSimulated: inv.pacSimulated ?? true,
      firstInvoice: inv.firstInvoice,
      guaranteeUntil: iso(inv.guaranteeUntil),
      overdueDays: open && days > 0 ? days : null,
      creditNotes: notes.map((n) => ({ id: n.id, number: n.number, reason: n.reason, total: m(n.total), issuedAt: n.issuedAt.toISOString() })),
      payment: { pending: !!pending, lastPageStatus: lastPage?.status ?? null },
      payGateways: open ? (["yappy", "tarjeta"] as const).filter((g) => this.gateways.has(g)) : [],
    };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Phase 5 portal view mappers (CONTRACT §5.3, F3). Customer-facing: no internal state (dunning, PAC attempts, tokens
// other than the invoice's own payment link, gateway references).

export type PortalInvoiceStatus = "pendiente" | "vencida" | "pagada" | "acreditada";

/**
 * The status a customer sees: `acreditada` and `pagada` as stored; an `emitida` invoice without balance is `pagada`;
 * with balance it is `vencida` once today (Panamá date) is after its due date (Panamá date), else `pendiente`.
 */
export function portalInvoiceStatus(status: InvoiceRow["status"], balance: string, dueDate: string, todayPa: string): PortalInvoiceStatus {
  if (status === "acreditada") return "acreditada";
  if (status === "pagada" || !isPositive(m(balance))) return "pagada";
  return todayPa > dueDate ? "vencida" : "pendiente";
}

export function portalInvoiceView(env: FacturacionEnv, inv: InvoiceRow, todayPa: string) {
  const dueDate = isoDatePa(dueDateOf(inv.dueAt));
  const balance = m(inv.balance);
  const status = portalInvoiceStatus(inv.status, balance, dueDate, todayPa);
  const payable = status === "pendiente" || status === "vencida";
  return {
    id: inv.id,
    number: inv.number,
    fiscalNumber: inv.fiscalNumber ?? null,
    cufe: inv.cufe ?? null,
    kind: inv.kind,
    period: inv.period ?? null,
    issuedAt: inv.issuedAt.toISOString(),
    dueDate,
    total: usd(m(inv.total)),
    balance: usd(balance),
    status,
    testDocument: inv.pacSimulated ?? true,
    payUrl: payable ? links.invoice(env, inv.id, inv.publicToken).url : null,
  };
}

export function portalCreditNoteView(n: typeof schema.creditNotes.$inferSelect, invoiceNumber: string | null) {
  return {
    id: n.id,
    number: n.number,
    fiscalNumber: n.fiscalNumber ?? null,
    invoiceNumber,
    issuedAt: n.issuedAt.toISOString(),
    total: usd(m(n.total)),
  };
}

function lineView(l: typeof schema.invoiceLines.$inferSelect) {
  return {
    id: l.id,
    ref: l.ref,
    code: l.code,
    description: l.description,
    qty: l.qty,
    unitPrice: m(l.unitPrice),
    amount: m(l.amount),
    source: l.source,
    period: l.period,
    componentId: l.componentId,
    subscriptionId: l.subscriptionId,
    creditedAmount: m(l.creditedAmount),
  };
}

function noteView(n: typeof schema.creditNotes.$inferSelect) {
  return {
    id: n.id,
    number: n.number,
    fiscalNumber: n.fiscalNumber,
    invoiceId: n.invoiceId,
    accountId: n.accountId,
    reason: n.reason,
    status: n.status,
    subtotal: m(n.subtotal),
    discount: m(n.discount),
    taxable: m(n.taxable),
    itbms: m(n.itbms),
    total: m(n.total),
    cufe: n.cufe,
    pacSimulated: n.pacSimulated,
    pdfReady: !!n.pdfKey,
    issuedAt: n.issuedAt.toISOString(),
  };
}
