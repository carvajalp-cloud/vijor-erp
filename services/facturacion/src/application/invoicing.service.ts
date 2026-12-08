import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, eq, inArray, isNotNull, isNull, like, ne, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { dueAtFor } from "../domain/dunning.js";
import { GUARANTEE_DAYS } from "../domain/guarantee.js";
import { documentNumber } from "../domain/numbering.js";
import { servedDays } from "../domain/proration.js";
import { servicesInstallmentLines, servicesOneTimeLines } from "../domain/services-billing.js";
import { type ComponentFacts, type LineDraft, advanceLines, comboActiveAt, comboLine, installationLine, matchesSignedTotal, oneTimeItemLines } from "../domain/recurring.js";
import { slaCreditLine, slaCredits, supportFeeBasis } from "../domain/sla.js";
import type { BillingTerms } from "../domain/terms.js";
import { daysInPeriod, nextPeriod, periodOf, periodStart, yearPa } from "../domain/time.js";
import { applyCredits, totals } from "../domain/totals.js";
import { countedUsersLine, extraVisitBillable, extraVisitLine, userArrears, userArrearsDelta } from "../domain/usage.js";
import * as schema from "../infrastructure/db/index.js";

import { linkTerminationLines, markCarrierCreditApplied, pendingCarrierCredits } from "./link-termination.js";
import { type ComponentRow, type SubscriptionRow, factsOf, termsOfRow } from "./subscriptions.service.js";
import {
  DAY,
  HOUR,
  type FactDb,
  type FactTx,
  type FacturacionEnv,
  type Scope,
  accountLock,
  gt,
  inScope,
  isPositive,
  m,
  neg,
  newToken,
  nextNumber,
  sub,
  sumMoney,
} from "./support.js";

export type InvoiceRow = typeof schema.invoices.$inferSelect;
export type InvoiceLineRow = typeof schema.invoiceLines.$inferSelect;
export type CreditNoteRow = typeof schema.creditNotes.$inferSelect;

/** Lines of a draft invoice and the ledger writes that happen only when the invoice is inserted. */
interface Draft {
  lines: LineDraft[];
  after: ((tx: FactTx, lineIds: ReadonlyMap<string, string>) => Promise<void>)[];
}

const prevPeriod = (p: string): string => periodOf(new Date(periodStart(p).getTime() - 1));
const later = (a: Date, b: Date): Date => (a.getTime() >= b.getTime() ? a : b);
const MAX_CATCH_UP_PERIODS = 36;

/**
 * F2 (sweep stage 1): one invoice per account and period, billed in advance from the snapshot (P3–P9), usage and SLA
 * credits on the next monthly invoice; every line has a unique business ref, so a repeated run is a no-op.
 * Also creates credit notes (F8/F9) and closing invoices (F9.3) for the termination service.
 */
@Injectable()
export class InvoicingService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** Stage 1 over every account with an active subscription in scope; one transaction per account. */
  async issueDue(now: Date, scope: Scope): Promise<number> {
    const rows = await this.db
      .selectDistinct({ accountId: schema.subscriptions.accountId })
      .from(schema.subscriptions)
      .innerJoin(schema.accountRm, eq(schema.accountRm.accountId, schema.subscriptions.accountId))
      .where(and(eq(schema.subscriptions.status, "activa"), inScope(schema.subscriptions.accountId, scope)));
    let issued = 0;
    for (const r of rows) {
      try {
        const inv = await this.db.transaction((tx) => this.issueForAccount(tx, r.accountId, now));
        if (inv) issued++;
      } catch (err) {
        this.log.error({ err, accountId: r.accountId }, "invoice issue failed; retried on the next sweep");
      }
    }
    return issued;
  }

  /** F2 for one account at `now` (advisory lock per account, T3). Returns the new invoice or null. */
  async issueForAccount(tx: FactTx, accountId: string, now: Date): Promise<InvoiceRow | null> {
    await accountLock(tx, accountId);
    const [account] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    if (!account) return null; // T4: wait for account_rm
    const subs = await tx
      .select()
      .from(schema.subscriptions)
      .where(and(eq(schema.subscriptions.accountId, accountId), eq(schema.subscriptions.status, "activa")))
      .orderBy(schema.subscriptions.startAt);
    if (subs.length === 0) return null;
    const comps = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.accountId, accountId));
    const facts = comps.map(factsOf);

    const current = periodOf(now);
    const ready = now.getTime() >= periodStart(current).getTime() + this.env.BILLING_ISSUE_HOUR * HOUR;
    const period = ready ? current : prevPeriod(current);
    const [mensual] = await tx
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.accountId, accountId), eq(schema.invoices.kind, "mensual"), eq(schema.invoices.period, period)));
    const kind: "mensual" | "alta" = mensual ? "alta" : "mensual";

    const draft: Draft = { lines: [], after: [] };
    let rate: string | null = null;
    let first: SubscriptionRow | null = null;
    const billedSubs: SubscriptionRow[] = [];
    for (const s of subs) {
      const terms = termsOfRow(s);
      if (!terms) continue;
      const own = comps.filter((c) => c.subscriptionId === s.id);
      const isFirst = !(await this.hasLines(tx, s.id));
      if (isFirst) {
        const support = own.find((c) => c.kind === "soporte");
        const internet = own.find((c) => c.kind === "internet");
        const productos = own.find((c) => c.kind === "productos");
        const servicios = own.find((c) => c.kind === "servicios");
        // wait for the other rows (A3: the productos row when the snapshot has product lines; A4: the servicios row)
        if ((terms.support && !support) || (terms.internet && !internet) || (terms.items.length > 0 && !productos) || (terms.services && !servicios)) continue;
        const sites = internet ? factsOf(internet).sites.length : 0;
        if (!s.signedMonthlyTotal || !matchesSignedTotal(terms, support?.contractUsers ?? 0, sites, m(s.signedMonthlyTotal))) {
          await this.flag(tx, s.id, "terminos_incompletos", "sin_terminos");
          this.log.warn({ subscriptionId: s.id }, "signed monthly total does not match the snapshot: billed by hand (§17 M1)");
          continue;
        }
      }
      const subRate = s.itbmsRate ?? terms.itbmsRate;
      if (rate !== null && subRate !== rate) {
        await this.flag(tx, s.id, "tasa_itbms_distinta");
        continue;
      }
      const before = draft.lines.length;
      await this.advance(tx, s, terms, own, facts, period, draft);
      // A5: one instalment of the one-time block with each invoice until all are billed
      if (terms.services) {
        const cuotas = servicesInstallmentLines(terms.services, s.id, own.find((c) => c.kind === "servicios")?.id);
        if (cuotas.length > 0) {
          const billed = await this.existingRefs(tx, cuotas.map((l) => l.ref));
          const next = cuotas.find((l) => !billed.has(l.ref) && !draft.lines.some((x) => x.ref === l.ref));
          if (next) draft.lines.push(next);
        }
      }
      // A2: the link early-termination charge of an internet component that ended while the subscription goes on
      draft.lines.push(...(await linkTerminationLines(tx, s, own, now)));
      if (isFirst) {
        const inst = installationLine(terms, s.id);
        if (inst) draft.lines.push(inst);
        // A3: the one-time product lines, once, with the first invoice
        const productos = own.find((c) => c.kind === "productos");
        const fresh = oneTimeItemLines(terms, s.id, productos?.id);
        const known = await this.existingRefs(tx, fresh.map((l) => l.ref));
        draft.lines.push(...fresh.filter((l) => !known.has(l.ref)));
        // A4: the one-time block of a services contract (installation, equipment), once, never mixed with the month
        if (terms.services) {
          const once = servicesOneTimeLines(terms.services, s.id, own.find((c) => c.kind === "servicios")?.id);
          const seen = await this.existingRefs(tx, once.map((l) => l.ref));
          draft.lines.push(...once.filter((l) => !seen.has(l.ref)));
        }
      }
      if (kind === "mensual") await this.usage(tx, s, terms, own, facts, draft);
      if (draft.lines.length > before) {
        rate ??= subRate;
        billedSubs.push(s);
        if (isFirst) first ??= s;
      }
    }
    if (kind === "mensual") await this.extraVisits(tx, accountId, subs, comps, draft);
    if (draft.lines.length === 0) return null;
    rate ??= subs.map((s) => s.itbmsRate).find((r): r is string => r !== null) ?? "0.0700";

    const charges = draft.lines.filter((l) => l.source !== "credito_sla");
    if (!charges.some((l) => isPositive(l.amount))) return null;
    // A2: carrier credits recognized for a site's link (negative conecta lines) while the charges still cover them;
    // one that does not fit stays pending for the next invoice
    let room = sumMoney(charges.map((l) => l.amount));
    for (const s of billedSubs) {
      for (const cr of await pendingCarrierCredits(tx, s.id)) {
        const next = sumMoney([room, cr.line.amount]);
        if (next.startsWith("-")) continue;
        room = next;
        charges.push(cr.line);
        draft.after.push((t, ids) => markCarrierCreditApplied(t, cr.id, ids.get(cr.line.ref)));
      }
    }
    const credits = draft.lines.filter((l) => l.source === "credito_sla");
    const { applied } = applyCredits(charges, credits);
    const lines = [...charges, ...applied];
    return this.insertInvoice(tx, {
      accountId,
      kind,
      period,
      rate,
      lines,
      now,
      first,
      after: draft.after,
      appliedCredits: applied,
    });
  }

  private async hasLines(tx: FactTx, subscriptionId: string): Promise<boolean> {
    const rows = await tx.select({ id: schema.invoiceLines.id }).from(schema.invoiceLines).where(eq(schema.invoiceLines.subscriptionId, subscriptionId)).limit(1);
    return rows.length > 0;
  }

  private async flag(tx: FactTx, subscriptionId: string, warning: "terminos_incompletos" | "tasa_itbms_distinta", status?: "sin_terminos"): Promise<void> {
    await tx
      .update(schema.subscriptions)
      .set({ warning, ...(status ? { status } : {}), updatedAt: new Date(), updatedBy: "system" })
      .where(eq(schema.subscriptions.id, subscriptionId));
  }

  private async existingRefs(tx: FactTx, refs: readonly string[]): Promise<Set<string>> {
    if (refs.length === 0) return new Set();
    const rows = await tx.select({ ref: schema.invoiceLines.ref }).from(schema.invoiceLines).where(inArray(schema.invoiceLines.ref, [...refs]));
    return new Set(rows.map((r) => r.ref));
  }

  /** F2.1–F2.2: advance lines of every component from its first unbilled period up to `period` (catch-up), + combo. */
  private async advance(tx: FactTx, s: SubscriptionRow, terms: BillingTerms, own: ComponentRow[], facts: ComponentFacts[], period: string, draft: Draft): Promise<void> {
    for (const c of own) {
      const f = factsOf(c);
      let p = periodOf(c.startAt);
      for (let i = 0; i < MAX_CATCH_UP_PERIODS && p <= period; i++, p = nextPeriod(p)) {
        if (c.effectiveEndAt && periodStart(p).getTime() >= c.effectiveEndAt.getTime()) break;
        const candidate = advanceLines(f, terms, p);
        if (candidate.length === 0) continue;
        const known = await this.existingRefs(tx, candidate.map((l) => l.ref));
        const fresh = candidate.filter((l) => !known.has(l.ref));
        if (fresh.length === 0) continue;
        draft.lines.push(...fresh.map((l) => ({ ...l, componentId: c.id, subscriptionId: s.id })));
        if (c.kind === "soporte" && s.comboPercent !== null) {
          const support = fresh.filter((l) => l.source === "plan" || l.source === "usuarios_contratados");
          if (support.length > 0 && comboActiveAt(facts, later(periodStart(p), c.startAt))) {
            const combo = comboLine(support, m(s.comboPercent), `combo:${c.id}:${p}`, p);
            if (combo && !(await this.existingRefs(tx, [combo.ref])).has(combo.ref)) draft.lines.push({ ...combo, componentId: c.id, subscriptionId: s.id });
          }
        }
      }
    }
  }

  /** F2.4 / F6: counted-users arrears (P6, needs BILLING_COUNTED_USERS) and SLA credits (P7) of one subscription. */
  async usage(tx: FactTx, s: SubscriptionRow, terms: BillingTerms, own: ComponentRow[], facts: ComponentFacts[], draft: Draft): Promise<void> {
    const support = own.filter((c) => c.kind === "soporte");
    if (support.length === 0 || !terms.support) return;
    const supportIds = support.map((c) => c.id);

    if (this.env.BILLING_COUNTED_USERS && terms.extraUserPrice) {
      const counts = await tx
        .select()
        .from(schema.usageUserCounts)
        .where(and(inArray(schema.usageUserCounts.componentId, supportIds), eq(schema.usageUserCounts.waived, false)));
      for (const row of counts) {
        const c = support.find((x) => x.id === row.componentId);
        if (!c) continue;
        const days = daysInPeriod(row.period);
        const served = servedDays(row.period, c.startAt, c.effectiveEndAt);
        const arrears = userArrears({ counted: row.counted, contractUsers: c.contractUsers, maxUsers: terms.support.maxUsers, extraUserPrice: terms.extraUserPrice, served, daysInPeriod: days });
        const delta = userArrearsDelta(row.billedAmount === null ? null : m(row.billedAmount), arrears.amount);
        if (delta === "0.00") continue;
        const version = row.version + 1;
        const line = countedUsersLine({
          componentId: c.id,
          subscriptionId: s.id,
          period: row.period,
          version,
          qty: arrears.qty,
          extraUserPrice: terms.extraUserPrice,
          amount: delta,
          served,
          daysInPeriod: days,
          delta: row.version > 0,
        });
        if (!line) continue;
        draft.lines.push(line);
        if (s.comboPercent !== null && comboActiveAt(facts, later(periodStart(row.period), c.startAt))) {
          const combo = comboLine([line], m(s.comboPercent), `combo_conteo:${c.id}:${row.period}:v${version}`, row.period);
          if (combo) draft.lines.push({ ...combo, componentId: c.id, subscriptionId: s.id });
        }
        draft.after.push(async (t) => {
          await t
            .update(schema.usageUserCounts)
            .set({ billedAmount: arrears.amount, version, updatedAt: new Date() })
            .where(eq(schema.usageUserCounts.id, row.id));
        });
      }
    }
    await this.slaCreditLines(tx, s, terms, support, facts, draft);
  }

  /** P7: credit per breached ticket (computed once, capped per month), the remainder of earlier carried credits. */
  private async slaCreditLines(tx: FactTx, s: SubscriptionRow, terms: BillingTerms, support: ComponentRow[], facts: ComponentFacts[], draft: Draft): Promise<void> {
    if (!s.slaCreditPercent) return;
    const percent = m(s.slaCreditPercent);
    const cap = s.slaCreditCapPercent === null ? null : m(s.slaCreditCapPercent);
    const ids = support.map((c) => c.id);
    const breaches = await tx
      .select()
      .from(schema.slaBreaches)
      .where(and(inArray(schema.slaBreaches.componentId, ids), isNull(schema.slaBreaches.ignoredReason)))
      .orderBy(schema.slaBreaches.breachedAt);
    const fresh = breaches.filter((b) => b.creditAmount === null);
    for (const c of support) {
      const mine = fresh.filter((b) => b.componentId === c.id);
      if (mine.length === 0) continue;
      const computed = breaches.filter((b) => b.componentId === c.id && b.creditAmount !== null);
      const credits = slaCredits(
        mine.map((b) => ({ ticketId: b.ticketId, period: b.period, breachedAt: b.breachedAt })),
        (p) => supportFeeBasis(terms, c.contractUsers, comboActiveAt(facts, later(periodStart(p), c.startAt))),
        percent,
        cap,
        (p) => sumMoney(computed.filter((b) => b.period === p).map((b) => m(b.creditAmount))),
      );
      for (const cr of credits) {
        await tx.update(schema.slaBreaches).set({ creditAmount: cr.amount, updatedAt: new Date() }).where(eq(schema.slaBreaches.ticketId, cr.ticketId));
        const b = breaches.find((x) => x.ticketId === cr.ticketId);
        if (b) b.creditAmount = cr.amount;
      }
    }
    for (const b of breaches) {
      const remaining = sub(m(b.creditAmount), m(b.creditApplied));
      if (!isPositive(remaining)) continue;
      const line = slaCreditLine({ ticketId: b.ticketId, ticketNumber: b.number, period: b.period, amount: remaining, componentId: b.componentId ?? undefined, subscriptionId: s.id });
      if (isPositive(m(b.creditApplied))) {
        const prior = await tx.select({ ref: schema.invoiceLines.ref }).from(schema.invoiceLines).where(like(schema.invoiceLines.ref, `sla:${b.ticketId}%`));
        line.ref = `sla:${b.ticketId}:p${prior.length + 1}`;
      }
      draft.lines.push(line);
    }
  }

  /** P8: billable extra visits of the account at the accepted price (snapshot fallback for older events). */
  private async extraVisits(tx: FactTx, accountId: string, subs: SubscriptionRow[], comps: ComponentRow[], draft: Draft): Promise<void> {
    const rows = await tx
      .select()
      .from(schema.extraVisits)
      .where(and(eq(schema.extraVisits.accountId, accountId), isNull(schema.extraVisits.invoiceLineId), isNull(schema.extraVisits.ignoredReason), isNotNull(schema.extraVisits.checkedOutAt)));
    for (const v of rows) {
      const comp = comps.find((c) => c.contractId === v.contractId) ?? comps.find((c) => c.kind === "soporte" && c.status === "activo") ?? comps.find((c) => c.kind === "soporte");
      const s = comp ? subs.find((x) => x.id === comp.subscriptionId) : undefined;
      const terms = s ? termsOfRow(s) : null;
      const price = v.unitPrice !== null ? m(v.unitPrice) : (terms?.extraVisitPrice ?? null);
      const facts = { acceptedAt: v.acceptedAt, checkedOutAt: v.checkedOutAt, voidedAt: v.voidedAt, billableExtra: v.billableExtra, price };
      if (!extraVisitBillable(facts)) {
        if (extraVisitBillable({ ...facts, price: "0.00" }) && price === null) {
          await tx.update(schema.extraVisits).set({ ignoredReason: "sin_precio", updatedAt: new Date() }).where(eq(schema.extraVisits.visitId, v.visitId));
        }
        continue;
      }
      if (!comp || !s || !v.checkedOutAt || price === null) {
        if (!comp) await tx.update(schema.extraVisits).set({ ignoredReason: "sin_contrato", updatedAt: new Date() }).where(eq(schema.extraVisits.visitId, v.visitId));
        continue;
      }
      const line = extraVisitLine({ visitId: v.visitId, ticketNumber: v.ticketNumber ?? "—", checkedOutAt: v.checkedOutAt, price, componentId: comp.id, subscriptionId: s.id });
      draft.lines.push(line);
      draft.after.push(async (t, ids) => {
        const lineId = ids.get(line.ref);
        if (lineId) await t.update(schema.extraVisits).set({ invoiceLineId: lineId, updatedAt: new Date() }).where(eq(schema.extraVisits.visitId, v.visitId));
      });
    }
  }

  /** Inserts a `borrador` invoice with its lines (F2.5): totals, Panamá-year number, token, due date, ledger writes. */
  async insertInvoice(
    tx: FactTx,
    x: {
      accountId: string;
      kind: "mensual" | "alta" | "cierre";
      period: string | null;
      rate: string;
      lines: LineDraft[];
      now: Date;
      first: SubscriptionRow | null;
      after: Draft["after"];
      appliedCredits: readonly LineDraft[];
    },
  ): Promise<InvoiceRow> {
    const t = totals(x.lines, x.rate);
    const year = yearPa(x.now);
    const number = documentNumber("FAC", year, await nextNumber(tx, `FAC-${year}`));
    const id = uuidv7();
    const [inv] = await tx
      .insert(schema.invoices)
      .values({
        id,
        number,
        accountId: x.accountId,
        kind: x.kind,
        period: x.period,
        status: "borrador",
        itbmsRate: x.rate,
        subtotal: t.subtotal,
        discount: t.discount,
        taxable: t.taxable,
        itbms: t.itbms,
        total: t.total,
        balance: t.total,
        issuedAt: x.now,
        dueAt: dueAtFor(x.now, this.env.BILLING_DUE_DAYS),
        firstInvoice: x.first !== null,
        guaranteeUntil: x.first ? new Date(x.first.startAt.getTime() + GUARANTEE_DAYS * DAY) : null,
        pacStatus: "pendiente",
        nextPacAt: x.now,
        publicToken: newToken(),
        correlationId: uuidv7(),
        createdBy: "system",
        updatedBy: "system",
      })
      .returning();
    if (!inv) throw new Error("invoice insert returned nothing");
    const ids = new Map<string, string>();
    const values = x.lines.map((l) => {
      const lineId = uuidv7();
      ids.set(l.ref, lineId);
      return {
        id: lineId,
        invoiceId: id,
        subscriptionId: l.subscriptionId ?? null,
        componentId: l.componentId ?? null,
        ref: l.ref,
        code: l.code,
        description: l.description,
        qty: l.qty,
        unitPrice: l.unitPrice,
        amount: l.amount,
        source: l.source,
        period: l.period ?? null,
        taxable: l.taxable,
      };
    });
    if (values.length > 0) await tx.insert(schema.invoiceLines).values(values);
    for (const fn of x.after) await fn(tx, ids);
    for (const c of x.appliedCredits) {
      const ticketId = /^sla:([0-9a-f-]{36})/.exec(c.ref)?.[1];
      if (!ticketId) continue;
      await tx
        .update(schema.slaBreaches)
        .set({ creditApplied: sql`${schema.slaBreaches.creditApplied} + ${neg(c.amount)}::numeric`, updatedAt: new Date() })
        .where(eq(schema.slaBreaches.ticketId, ticketId));
    }
    return inv;
  }

  /**
   * F9.3: the closing invoice of a subscription (termination charge, unbilled usage and SLA credits of that
   * subscription). Returns the invoice (or null when there is no positive line) and the SLA credits that did not fit.
   */
  async issueClosing(tx: FactTx, s: SubscriptionRow, extra: LineDraft[], now: Date, opts: { waiveUsage: boolean }): Promise<{ invoice: InvoiceRow | null; carried: { ref: string; amount: string }[] }> {
    await accountLock(tx, s.accountId);
    const terms = termsOfRow(s);
    const comps = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.accountId, s.accountId));
    const own = comps.filter((c) => c.subscriptionId === s.id);
    const draft: Draft = { lines: [...extra], after: [] };
    if (terms) {
      if (opts.waiveUsage && own.length > 0) {
        await tx
          .update(schema.usageUserCounts)
          .set({ waived: true, updatedAt: new Date() })
          .where(inArray(schema.usageUserCounts.componentId, own.map((c) => c.id)));
      }
      await this.usage(tx, s, terms, own, comps.map(factsOf), draft);
    }
    await this.extraVisits(tx, s.accountId, [s], own, draft);
    const charges = draft.lines.filter((l) => l.source !== "credito_sla");
    const credits = draft.lines.filter((l) => l.source === "credito_sla");
    if (!charges.some((l) => isPositive(l.amount))) {
      return { invoice: null, carried: credits.map((c) => ({ ref: c.ref, amount: neg(c.amount) })) };
    }
    const { applied, carried } = applyCredits(charges, credits);
    const rate = s.itbmsRate ?? terms?.itbmsRate ?? "0.0700";
    const invoice = await this.insertInvoice(tx, { accountId: s.accountId, kind: "cierre", period: null, rate, lines: [...charges, ...applied], now, first: null, after: draft.after, appliedCredits: applied });
    return { invoice, carried };
  }

  /** Σ net taxable and ITBMS already credited on an invoice (credit notes not rejected). */
  async credited(tx: FactTx | FactDb, invoiceId: string): Promise<{ taxable: string; itbms: string; total: string }> {
    const rows = await tx
      .select({ taxable: schema.creditNotes.taxable, itbms: schema.creditNotes.itbms, total: schema.creditNotes.total })
      .from(schema.creditNotes)
      .where(and(eq(schema.creditNotes.invoiceId, invoiceId), ne(schema.creditNotes.status, "rechazada")));
    return { taxable: sumMoney(rows.map((r) => m(r.taxable))), itbms: sumMoney(rows.map((r) => m(r.itbms))), total: sumMoney(rows.map((r) => m(r.total))) };
  }

  /**
   * F8/F9: a `borrador` credit note against an invoice (§17 B1 net amounts already computed by the domain);
   * the credited invoice lines get their `credited_amount` increased in the same transaction.
   */
  async createCreditNote(
    tx: FactTx,
    x: {
      invoice: InvoiceRow;
      reason: "garantia" | "terminacion" | "ajuste" | "credito_sla";
      lines: { invoiceLineId: string | null; ref: string; description: string; amount: string }[];
      subtotal: string;
      discount: string;
      net: string;
      itbms: string;
      total: string;
      now: Date;
    },
  ): Promise<CreditNoteRow | null> {
    if (!isPositive(x.total) || x.lines.length === 0) return null;
    const known = await tx.select({ ref: schema.creditNoteLines.ref }).from(schema.creditNoteLines).where(inArray(schema.creditNoteLines.ref, x.lines.map((l) => l.ref)));
    if (known.length > 0) return null; // idempotent by line refs
    const year = yearPa(x.now);
    const number = documentNumber("NC", year, await nextNumber(tx, `NC-${year}`));
    const id = uuidv7();
    const [cn] = await tx
      .insert(schema.creditNotes)
      .values({
        id,
        number,
        invoiceId: x.invoice.id,
        accountId: x.invoice.accountId,
        reason: x.reason,
        status: "borrador",
        subtotal: x.subtotal,
        discount: x.discount,
        taxable: x.net,
        itbms: x.itbms,
        total: x.total,
        pacStatus: "pendiente",
        nextPacAt: x.now,
        issuedAt: x.now,
        correlationId: x.invoice.correlationId,
        createdBy: "system",
        updatedBy: "system",
      })
      .returning();
    await tx.insert(schema.creditNoteLines).values(x.lines.map((l) => ({ id: uuidv7(), creditNoteId: id, invoiceLineId: l.invoiceLineId, ref: l.ref, description: l.description, amount: l.amount })));
    for (const l of x.lines) {
      if (!l.invoiceLineId) continue;
      await tx
        .update(schema.invoiceLines)
        .set({ creditedAmount: sql`${schema.invoiceLines.creditedAmount} + ${l.amount}::numeric` })
        .where(eq(schema.invoiceLines.id, l.invoiceLineId));
    }
    return cn ?? null;
  }

  async lines(tx: FactTx | FactDb, invoiceId: string): Promise<InvoiceLineRow[]> {
    return tx.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoiceId)).orderBy(schema.invoiceLines.createdAt, schema.invoiceLines.ref);
  }

  /** Remaining creditable taxable of an invoice (B1 cap) — positive or "0.00". */
  async creditableRoom(tx: FactTx, inv: InvoiceRow): Promise<{ taxable: string; itbms: string }> {
    const c = await this.credited(tx, inv.id);
    const t = sub(m(inv.taxable), c.taxable);
    const i = sub(m(inv.itbms), c.itbms);
    return { taxable: gt(t, "0.00") ? t : "0.00", itbms: gt(i, "0.00") ? i : "0.00" };
  }
}
