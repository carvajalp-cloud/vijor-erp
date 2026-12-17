import { Inject, Injectable } from "@nestjs/common";
import { type ContratoCancelado, CostoOperadorAbsorbido, type PayloadOf } from "@vijor/events";
import { type AuthUser, DB, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, desc, eq, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type LinkTerminationInput, type TerminationCalc, terminationCalc } from "../domain/early-termination.js";
import { type CreditableLine, creditNoteAllocation, guaranteeCredit, withinGuarantee } from "../domain/guarantee.js";
import { advanceLines } from "../domain/recurring.js";
import { SERVICES_TEMPLATE_A5, servicesA5CancellationLines, servicesCancellationApplies, servicesEarlyCancellationLine, servicesInstallmentLines } from "../domain/services-billing.js";
import { type ContractExit, terminationCharge, terminationLine, unservedCredit } from "../domain/termination.js";
import { addDaysPa, dayStartPa, periodStart } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { type InvoiceRow, InvoicingService } from "./invoicing.service.js";
import { linkTerminationLines, resoldLinksOf } from "./link-termination.js";
import { SettingsService } from "./settings.service.js";
import { SlaService } from "./sla.service.js";
import { type ComponentRow, type SubscriptionRow, factsOf, termsOfRow } from "./subscriptions.service.js";
import { type EventMeta, type FactDb, type FactTx, type Scope, fail, inScope, isPositive, m, min, sub, sumMoney } from "./support.js";

/** A3: `productos` = the unused part of a monthly product line (one-time lines have no period and are never credited). */
const UNSERVED_SOURCES = new Set(["plan", "usuarios_contratados", "conecta", "productos"]);

/** A2: what the ERP sends with «Calcular terminación anticipada» / «Confirmar» (validated by `http/dto.ts`). */
export interface TerminationInputsBody {
  exit: ContractExit;
  effectiveDate?: string | undefined;
  sites: LinkTerminationInput[];
}

/** Ends the subscription's term: the creditable line view of an invoice (domain shape). */
function creditable(lines: readonly (typeof schema.invoiceLines.$inferSelect)[]): CreditableLine[] {
  return lines.map((l) => ({ id: l.id, ref: l.ref, componentId: l.componentId, source: l.source, period: l.period, amount: m(l.amount), creditedAmount: m(l.creditedAmount) }));
}

/**
 * F8 (guarantee) and F9 (termination, template 2026-11-A1): credit notes of unserved or guaranteed lines (net of the
 * combo, §17 B1), the closing invoice with the early-termination charge, leftover SLA credits as `credito_sla`
 * credit notes (§17 H5), and the ERP preview.
 */
@Injectable()
export class TerminationService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(InvoicingService) private readonly invoicing: InvoicingService,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  /** `clientes.contrato.cancelado` → component end + the credit notes it implies. */
  async onContractCancelled(tx: FactTx, p: PayloadOf<typeof ContratoCancelado>, meta: EventMeta): Promise<{ exit: ContractExit; creditNotes: number } | null> {
    if (await this.settings.beforeCutover(tx, meta)) return null;
    const [c] = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.contractId, p.contractId)).for("update");
    if (!c) return null;
    const [s] = await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, c.subscriptionId));
    if (!s) return null;
    const cancelledAt = new Date(p.cancelledAt);
    const effectiveAt = new Date(p.effectiveAt);
    const exit: ContractExit = p.exit ?? (p.withinGuarantee ? "garantia" : effectiveAt.getTime() >= s.endAt.getTime() ? "no_renovacion" : "anticipada");
    await tx
      .update(schema.subscriptionComponents)
      .set({
        effectiveEndAt: effectiveAt,
        exit,
        cancelledAt,
        status: effectiveAt.getTime() <= cancelledAt.getTime() ? "terminado" : "activo",
        updatedAt: new Date(),
        updatedBy: "system",
      })
      .where(eq(schema.subscriptionComponents.id, c.id));
    const ended: ComponentRow = { ...c, effectiveEndAt: effectiveAt, exit, cancelledAt };
    if (s.status === "sin_terminos" || s.status === "por_instalar") return { exit, creditNotes: 0 };
    // A2: the link breakdown with the recorded exit and end (billed when the service ends; guarantee → absorbed cost)
    if (c.kind === "internet") await this.computeLinks(tx, s, ended, cancelledAt);
    let notes = 0;
    // A3 (owner 2026-11-21): the guarantee covers none of the product lines: a productos component is credited only
    // for its unused monthly days, whatever exit is recorded
    if (exit === "garantia" && c.kind !== "productos") {
      notes = await this.guarantee(tx, ended, cancelledAt);
      await tx.update(schema.usageUserCounts).set({ waived: true, updatedAt: new Date() }).where(eq(schema.usageUserCounts.componentId, c.id));
    } else {
      const others = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.subscriptionId, s.id));
      const last = !others.some((o) => o.id !== c.id && (o.effectiveEndAt === null || o.effectiveEndAt.getTime() > effectiveAt.getTime()));
      notes = await this.unserved(tx, s, ended, last ? "terminacion" : "ajuste", cancelledAt);
    }
    return { exit, creditNotes: notes };
  }

  private async invoicesWithComponent(tx: FactTx, componentId: string): Promise<InvoiceRow[]> {
    const rows = await tx
      .selectDistinct({ id: schema.invoiceLines.invoiceId })
      .from(schema.invoiceLines)
      .where(eq(schema.invoiceLines.componentId, componentId));
    if (rows.length === 0) return [];
    return tx
      .select()
      .from(schema.invoices)
      .where(and(inArray(schema.invoices.id, rows.map((r) => r.id)), inArray(schema.invoices.status, ["borrador", "emitida", "pagada"])))
      .orderBy(schema.invoices.issuedAt);
  }

  private async allocate(tx: FactTx, inv: InvoiceRow, wanted: { invoiceLineId: string; amount: string }[]) {
    const lines = await this.invoicing.lines(tx, inv.id);
    const credited = await this.invoicing.credited(tx, inv.id);
    const alloc = creditNoteAllocation({
      wanted,
      invoiceLines: creditable(lines),
      invoice: { taxable: m(inv.taxable), itbms: m(inv.itbms), creditedTaxable: credited.taxable, creditedItbms: credited.itbms, itbmsRate: inv.itbmsRate },
    });
    return { alloc, lines };
  }

  /** F8.2: one credit note per invoice for the recurring lines of the component (net of the combo, §17 B1). */
  private async guarantee(tx: FactTx, c: ComponentRow, now: Date): Promise<number> {
    let n = 0;
    for (const inv of await this.invoicesWithComponent(tx, c.id)) {
      const lines = await this.invoicing.lines(tx, inv.id);
      const wanted = guaranteeCredit(creditable(lines), new Set([c.id]));
      if (wanted.length === 0) continue;
      const { alloc } = await this.allocate(tx, inv, wanted);
      const cn = await this.invoicing.createCreditNote(tx, {
        invoice: inv,
        reason: "garantia",
        lines: alloc.lines.map((l) => ({ invoiceLineId: l.invoiceLineId, ref: `garantia:${l.invoiceLineId}`, description: describe(lines, l.invoiceLineId), amount: l.amount })),
        ...amounts(alloc),
        now,
      });
      if (cn) n++;
    }
    return n;
  }

  /** F9.2: unserved prepaid days of the component → credit note against the invoice that billed them. */
  private async unserved(tx: FactTx, s: SubscriptionRow, c: ComponentRow, reason: "terminacion" | "ajuste", now: Date): Promise<number> {
    const terms = termsOfRow(s);
    if (!terms || !c.effectiveEndAt) return 0;
    const end = c.effectiveEndAt;
    let n = 0;
    for (const inv of await this.invoicesWithComponent(tx, c.id)) {
      const lines = await this.invoicing.lines(tx, inv.id);
      const wanted: { invoiceLineId: string; amount: string }[] = [];
      for (const l of lines) {
        if (l.componentId !== c.id || !l.period || !UNSERVED_SOURCES.has(l.source)) continue;
        const full = advanceLines({ ...factsOf(c), startAt: periodStart(l.period), effectiveEndAt: null }, terms, l.period).find((x) => x.ref === l.ref);
        if (!full) continue;
        const credit = unservedCredit(m(l.amount), full.amount, l.period, c.startAt, end);
        const left = sub(credit, m(l.creditedAmount));
        if (isPositive(left)) wanted.push({ invoiceLineId: l.id, amount: left });
      }
      if (wanted.length === 0) continue;
      const { alloc } = await this.allocate(tx, inv, wanted);
      const cn = await this.invoicing.createCreditNote(tx, {
        invoice: inv,
        reason,
        lines: alloc.lines.map((l) => ({ invoiceLineId: l.invoiceLineId, ref: `no_servido:${l.invoiceLineId}:${end.toISOString()}`, description: describe(lines, l.invoiceLineId), amount: l.amount })),
        ...amounts(alloc),
        now,
      });
      if (cn) n++;
    }
    return n;
  }

  /** Sweep stage 7 (F9.3): subscriptions whose last component ended → closing invoice, SLA leftovers, `terminada`. */
  async closeEnded(now: Date, scope: Scope): Promise<number> {
    const subs = await this.db
      .select()
      .from(schema.subscriptions)
      .where(and(inArray(schema.subscriptions.status, ["activa", "sin_terminos", "por_instalar"]), inScope(schema.subscriptions.accountId, scope)));
    let n = 0;
    for (const s of subs) {
      try {
        if (await this.db.transaction((tx) => this.close(tx, s.id, now))) n++;
      } catch (err) {
        this.log.error({ err, subscriptionId: s.id }, "closing failed; retried on the next sweep");
      }
    }
    return n;
  }

  async close(tx: FactTx, subscriptionId: string, now: Date): Promise<boolean> {
    const [s] = await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, subscriptionId)).for("update");
    if (!s || s.status === "terminada") return false;
    const comps = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.subscriptionId, s.id));
    if (comps.length === 0 || comps.some((c) => !c.effectiveEndAt || c.effectiveEndAt.getTime() > now.getTime())) {
      // flip components that already ended
      for (const c of comps) {
        if (c.status === "activo" && c.effectiveEndAt && c.effectiveEndAt.getTime() <= now.getTime()) {
          await tx.update(schema.subscriptionComponents).set({ status: "terminado", updatedAt: new Date() }).where(eq(schema.subscriptionComponents.id, c.id));
        }
      }
      return false;
    }
    await tx.update(schema.subscriptionComponents).set({ status: "terminado", updatedAt: new Date() }).where(eq(schema.subscriptionComponents.subscriptionId, s.id));
    const last = [...comps].sort((a, b) => (b.effectiveEndAt?.getTime() ?? 0) - (a.effectiveEndAt?.getTime() ?? 0))[0];
    if (!last?.effectiveEndAt) return false;
    const exit: ContractExit = last.exit ?? "no_renovacion";
    if (s.status === "sin_terminos" || s.status === "por_instalar") {
      await tx.update(schema.subscriptions).set({ status: "terminada", endedAt: now, termination: { exit, effectiveAt: last.effectiveEndAt.toISOString(), charge: "0.00", monthsLeft: 0, reason: s.status }, updatedAt: new Date() }).where(eq(schema.subscriptions.id, s.id));
      return true;
    }
    const slaExit = exit === "salida_sla" ? await this.sla.exitWindow(tx, s.accountId, last.cancelledAt ?? now) : null;
    const charge = terminationCharge({
      exit,
      templateVersion: s.templateVersion,
      renewedCount: s.renewedCount,
      installationWaived: s.installationWaived,
      installationValue: s.installationValue === null ? null : m(s.installationValue),
      termMonths: s.termMonths,
      initialEndAt: s.initialEndAt,
      effectiveAt: last.effectiveEndAt,
      lastComponent: true,
      slaExitEligible: slaExit?.eligible ?? false,
    });
    const extra = isPositive(charge.amount)
      ? [terminationLine({ subscriptionId: s.id, installationValue: m(s.installationValue), termMonths: s.termMonths, monthsLeft: charge.monthsLeft, amount: charge.amount })]
      : [];
    // A4 (Phase 9): the fixed early-cancellation charge of a 2027 services contract (owner 2026-12-08)
    const svcTerms = termsOfRow(s)?.services;
    const svcComp = comps.find((x) => x.kind === "servicios");
    if (svcTerms && svcComp && servicesCancellationApplies({ templateVersion: s.templateVersion, exit, renewedCount: s.renewedCount, effectiveAt: last.effectiveEndAt, initialEndAt: s.initialEndAt, slaExitEligible: slaExit?.eligible ?? false })) {
      if (s.templateVersion === SERVICES_TEMPLATE_A5) {
        // A5 (the 2027 page): missing months + pending instalments + the bonus month
        const billedRefs = await this.billedRefs(tx, servicesInstallmentLines(svcTerms, s.id, svcComp.id).map((l) => l.ref));
        extra.push(...servicesA5CancellationLines(svcTerms, { subscriptionId: s.id, componentId: svcComp.id, effectiveAt: last.effectiveEndAt, initialEndAt: s.initialEndAt, billedRefs }));
      } else {
        const fee = servicesEarlyCancellationLine(svcTerms, s.id, svcComp.id);
        if (fee) extra.push(fee);
      }
    }
    // A2: link charges of the internet component not billed yet (refs `terminacion_enlace:*`)
    extra.push(...(await linkTerminationLines(tx, s, comps, now)));
    const { invoice, carried } = await this.invoicing.issueClosing(tx, s, extra, now, { waiveUsage: exit === "garantia" });
    const unapplied = await this.leftoverCredits(tx, s, carried, now);
    await tx
      .update(schema.subscriptions)
      .set({
        status: "terminada",
        endedAt: now,
        termination: {
          exit,
          effectiveAt: last.effectiveEndAt.toISOString(),
          charge: charge.amount,
          monthsLeft: charge.monthsLeft,
          reason: charge.reason,
          ...(invoice ? { closingInvoiceId: invoice.id } : {}),
          ...(exit === "salida_sla" && !slaExit?.eligible ? { warning: "salida_sla_no_verificada" } : {}),
          ...(isPositive(unapplied) ? { slaCreditUnapplied: unapplied } : {}),
        },
        updatedAt: new Date(),
        updatedBy: "system",
      })
      .where(eq(schema.subscriptions.id, s.id));
    return true;
  }

  /** §17 H5: SLA credits that did not fit on the closing invoice → `credito_sla` credit notes, newest invoice first. */
  /** A5: which of these line refs were already billed (any invoice). */
  private async billedRefs(tx: FactTx, refs: readonly string[]): Promise<Set<string>> {
    if (refs.length === 0) return new Set();
    const rows = await tx.select({ ref: schema.invoiceLines.ref }).from(schema.invoiceLines).where(inArray(schema.invoiceLines.ref, [...refs]));
    return new Set(rows.map((r) => r.ref));
  }

  private async leftoverCredits(tx: FactTx, s: SubscriptionRow, carried: { ref: string; amount: string }[], now: Date): Promise<string> {
    if (carried.length === 0) return "0.00";
    const ids = await tx.selectDistinct({ id: schema.invoiceLines.invoiceId }).from(schema.invoiceLines).where(eq(schema.invoiceLines.subscriptionId, s.id));
    const invoices = ids.length
      ? await tx
          .select()
          .from(schema.invoices)
          .where(and(inArray(schema.invoices.id, ids.map((r) => r.id)), inArray(schema.invoices.status, ["emitida", "pagada", "borrador"])))
          .orderBy(desc(schema.invoices.issuedAt))
      : [];
    let left = "0.00";
    for (const c of carried) {
      const ticketId = /^sla:([0-9a-f-]{36})/.exec(c.ref)?.[1];
      let remaining = c.amount;
      for (const inv of invoices) {
        if (!isPositive(remaining) || !ticketId) break;
        const room = await this.invoicing.creditableRoom(tx, inv);
        const take = min(remaining, room.taxable);
        if (!isPositive(take)) continue;
        const ref = `sla_cierre:${ticketId}:${inv.id}`;
        const { alloc } = await this.allocate(tx, inv, [{ invoiceLineId: ref, amount: take }]);
        if (!isPositive(alloc.net)) continue;
        const cn = await this.invoicing.createCreditNote(tx, {
          invoice: inv,
          reason: "credito_sla",
          lines: alloc.lines.filter((l) => l.invoiceLineId === ref).map((l) => ({ invoiceLineId: null, ref, description: "Ajuste de facturación al cierre del contrato", amount: l.amount })),
          ...amounts(alloc),
          now,
        });
        if (!cn) continue;
        remaining = sub(remaining, alloc.net);
        await tx
          .update(schema.slaBreaches)
          .set({ creditApplied: sumMoney([m((await tx.select().from(schema.slaBreaches).where(eq(schema.slaBreaches.ticketId, ticketId)))[0]?.creditApplied), alloc.net]), updatedAt: new Date() })
          .where(eq(schema.slaBreaches.ticketId, ticketId));
      }
      left = sumMoney([left, remaining]);
    }
    return left;
  }

  // ── A2: early-termination recalculation with the resold links (owner 2026-11-21) ───────────────────────────────

  /** Whether `c` is the last component in force of `s` at `effectiveAt`. */
  private async isLast(tx: FactTx | FactDb, s: SubscriptionRow, c: ComponentRow, effectiveAt: Date): Promise<boolean> {
    const others = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.subscriptionId, s.id));
    return !others.some((o) => o.id !== c.id && (o.effectiveEndAt === null || o.effectiveEndAt.getTime() > effectiveAt.getTime()));
  }

  private async calc(
    tx: FactTx | FactDb,
    s: SubscriptionRow,
    c: ComponentRow,
    exit: ContractExit,
    effectiveAt: Date,
    linkInputs: readonly LinkTerminationInput[],
    slaEligible: boolean,
  ): Promise<TerminationCalc> {
    return terminationCalc({
      exit,
      templateVersion: s.templateVersion,
      renewedCount: s.renewedCount,
      installationWaived: s.installationWaived,
      installationValue: s.installationValue === null ? null : m(s.installationValue),
      termMonths: s.termMonths,
      initialEndAt: s.initialEndAt,
      effectiveAt,
      lastComponent: await this.isLast(tx, s, c, effectiveAt),
      slaExitEligible: slaEligible,
      internetEnds: c.kind === "internet",
      links: resoldLinksOf(termsOfRow(s), c),
      linkInputs,
    });
  }

  /**
   * Called when the cancellation of an internet component is recorded (and when inputs are saved after it): stores the
   * breakdown on `termination_inputs` and, for the guarantee, the cost Vijor absorbs (one row + one event per site).
   */
  private async computeLinks(tx: FactTx, s: SubscriptionRow, c: ComponentRow, now: Date): Promise<TerminationCalc | null> {
    if (!c.exit || !c.effectiveEndAt) return null;
    const links = resoldLinksOf(termsOfRow(s), c);
    if (links.length === 0) return null;
    const [row] = await tx.select().from(schema.terminationInputs).where(eq(schema.terminationInputs.contractId, c.contractId)).for("update");
    const inputs = (row?.sites ?? []) as LinkTerminationInput[];
    const slaEligible = c.exit === "salida_sla" ? (await this.sla.exitWindow(tx, s.accountId, c.cancelledAt ?? now)).eligible : false;
    const result = await this.calc(tx, s, c, c.exit, c.effectiveEndAt, inputs, slaEligible);
    const values = { computed: result, computedAt: now, updatedAt: now, updatedBy: "system" };
    if (row) await tx.update(schema.terminationInputs).set(values).where(eq(schema.terminationInputs.contractId, c.contractId));
    else await tx.insert(schema.terminationInputs).values({ contractId: c.contractId, subscriptionId: s.id, componentId: c.id, accountId: s.accountId, sites: [], ...values, createdBy: "system" });
    if (result.missing.length > 0) this.log.warn({ contractId: c.contractId, missing: result.missing }, "link early termination without the carrier penalty: nothing charged for those sites until it is entered");
    for (const a of result.absorbed) {
      const id = uuidv7();
      const [ins] = await tx
        .insert(schema.absorbedCosts)
        .values({
          id,
          accountId: s.accountId,
          subscriptionId: s.id,
          contractId: c.contractId,
          site: a.site,
          siteIdx: a.idx,
          amount: a.amount,
          penalty: a.penalty,
          installation: a.installation,
          reference: a.reference ?? null,
          effectiveAt: c.effectiveEndAt,
          createdBy: "system",
          updatedBy: "system",
        })
        .onConflictDoNothing()
        .returning({ id: schema.absorbedCosts.id });
      if (!ins) continue; // business key (contract × site): recorded by an earlier run
      const [acct] = await tx.select({ company: schema.accountRm.company }).from(schema.accountRm).where(eq(schema.accountRm.accountId, s.accountId));
      await this.outbox.enqueue(
        tx,
        CostoOperadorAbsorbido,
        {
          costId: id,
          accountId: s.accountId,
          ...(acct?.company ? { company: acct.company } : {}),
          subscriptionId: s.id,
          contractId: c.contractId,
          siteIdx: a.idx,
          site: a.site,
          amount: { amount: a.amount, currency: "USD" },
          penalty: { amount: a.penalty, currency: "USD" },
          installation: { amount: a.installation, currency: "USD" },
          ...(a.reference ? { reference: a.reference } : {}),
          effectiveAt: c.effectiveEndAt.toISOString(),
          recordedAt: now.toISOString(),
        },
        { correlationId: s.correlationId, actor: { kind: "system" } },
      );
    }
    return result;
  }

  /**
   * `PUT /contracts/:contractId/termination-inputs` (ERP «Calcular terminación anticipada» → Confirmar): what the person
   * entered per resold site. Refused while a charged site lacks its carrier penalty. When the cancellation is already
   * recorded, the breakdown is recomputed at once with the recorded exit and end.
   */
  async saveInputs(contractId: string, body: TerminationInputsBody, user: AuthUser | undefined, now = new Date()) {
    const preview = await this.preview(contractId, body.exit, body.effectiveDate, now, body.sites);
    if (preview.resoldSites.length === 0) throw fail.conflict("contrato_no_internet");
    if (preview.missing.length > 0) throw fail.conflict("falta_penalidad", `Falta la penalidad del operador en: ${preview.missing.join("; ")}.`);
    const by = user?.sub ?? "system";
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.contractId, contractId)).for("update");
      if (!c) throw fail.notFound("Este contrato no está en facturación.");
      const [s] = await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, c.subscriptionId));
      if (!s) throw fail.notFound("Este contrato no está en facturación.");
      const values = { exitHint: body.exit, effectiveDate: body.effectiveDate ?? null, sites: body.sites, updatedAt: now, updatedBy: by };
      await tx
        .insert(schema.terminationInputs)
        .values({ contractId, subscriptionId: s.id, componentId: c.id, accountId: s.accountId, ...values, createdBy: by })
        .onConflictDoUpdate({ target: schema.terminationInputs.contractId, set: values });
      const recorded = c.exit ? await this.computeLinks(tx, s, c, now) : null;
      return { ...preview, saved: true, recordedExit: c.exit ?? null, ...(recorded ? { computed: recorded } : {}) };
    });
  }

  /** `GET /contracts/:contractId/termination-inputs`: what was saved and, after the cancellation, the computed breakdown. */
  async inputsOf(contractId: string) {
    const [row] = await this.db.select().from(schema.terminationInputs).where(eq(schema.terminationInputs.contractId, contractId));
    if (!row) throw fail.notFound("No hay datos de terminación guardados para este contrato.");
    return { contractId, exitHint: row.exitHint, effectiveDate: row.effectiveDate, sites: row.sites, computed: row.computed, computedAt: row.computedAt?.toISOString() ?? null, updatedBy: row.updatedBy };
  }

  /** `GET /contracts/:contractId/termination-preview?exit=&effectiveDate=` (F12); no date (only `no_renovacion`) = the current term end. */
  async preview(contractId: string, exitIn: ContractExit, effectiveDate: string | undefined, now = new Date(), linkInputs: readonly LinkTerminationInput[] = []) {
    const [c] = await this.db.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.contractId, contractId));
    if (!c) throw fail.notFound("Este contrato no está en facturación.");
    const [s] = await this.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, c.subscriptionId));
    if (!s) throw fail.notFound("Este contrato no está en facturación.");
    if (s.status === "sin_terminos") throw fail.conflict("sin_terminos");
    let effectiveAt = s.endAt;
    if (effectiveDate !== undefined) {
      const [y, mo, d] = effectiveDate.split("-").map(Number);
      // 00:00 Panamá of the day after the date (the same rule as clientes' cancellationPlan)
      effectiveAt = addDaysPa(dayStartPa(new Date(Date.UTC(y ?? 1970, (mo ?? 1) - 1, d ?? 1, 17))), 1);
    }
    const exit: ContractExit = withinGuarantee(s.startAt, now) && c.kind !== "productos" ? "garantia" : exitIn;
    const others = await this.db.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.subscriptionId, s.id));
    const lastComponent = !others.some((o) => o.id !== c.id && (o.effectiveEndAt === null || o.effectiveEndAt.getTime() > effectiveAt.getTime()));
    const slaExit = await this.sla.exitWindow(this.db, s.accountId, now);
    const charge = terminationCharge({
      exit,
      templateVersion: s.templateVersion,
      renewedCount: s.renewedCount,
      installationWaived: s.installationWaived,
      installationValue: s.installationValue === null ? null : m(s.installationValue),
      termMonths: s.termMonths,
      initialEndAt: s.initialEndAt,
      effectiveAt,
      lastComponent,
      slaExitEligible: slaExit.eligible,
    });
    const terms = termsOfRow(s);
    const calc = await this.calc(this.db, s, c, exit, effectiveAt, linkInputs, slaExit.eligible);
    let unserved = "0.00";
    if (terms && exit !== "garantia") {
      const lines = await this.db.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.componentId, c.id));
      for (const l of lines) {
        if (!l.period || !UNSERVED_SOURCES.has(l.source)) continue;
        const full = advanceLines({ ...factsOf(c), startAt: periodStart(l.period), effectiveEndAt: null }, terms, l.period).find((x) => x.ref === l.ref);
        if (full) unserved = sumMoney([unserved, unservedCredit(m(l.amount), full.amount, l.period, c.startAt, effectiveAt)]);
      }
    }
    return {
      exit,
      effectiveAt: effectiveAt.toISOString(),
      charge: charge.amount,
      monthsLeft: charge.monthsLeft,
      reason: charge.reason,
      installationValue: s.installationValue === null ? null : m(s.installationValue),
      installationWaived: s.installationWaived,
      renewedCount: s.renewedCount,
      slaExit: { eligible: slaExit.eligible, count90: slaExit.count90, until: slaExit.until?.toISOString() ?? null },
      unservedCredit: unserved,
      lastComponent,
      // A2 recalculation: every line with its basis and clause, the total, the sites still missing a penalty
      templateVersion: s.templateVersion,
      resoldSites: resoldLinksOf(terms, c),
      total: calc.total,
      breakdown: calc.lines,
      missing: calc.missing,
      absorbed: calc.absorbed,
    };
  }
}

/** The totals of an allocation (its `lines` are mapped by the caller). */
function amounts(a: { subtotal: string; discount: string; net: string; itbms: string; total: string }) {
  return { subtotal: a.subtotal, discount: a.discount, net: a.net, itbms: a.itbms, total: a.total };
}

function describe(lines: readonly (typeof schema.invoiceLines.$inferSelect)[], id: string): string {
  const l = lines.find((x) => x.id === id);
  return (l?.description ?? "Ajuste").slice(0, 300);
}
