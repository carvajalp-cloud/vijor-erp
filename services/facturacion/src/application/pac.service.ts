import { Inject, Injectable } from "@nestjs/common";
import { DocumentoFiscalRechazado, FacturaEmitida, NotaCreditoEmitida } from "@vijor/events";
import { DB, ENV, LOGGER, type Logger, OutboxWriter, PdfService, StorageService } from "@vijor/service-kit";
import { and, eq, isNotNull, isNull, lt, lte, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { fiscalNumber, fiscalSeries } from "../domain/numbering.js";
import type { LineDraft } from "../domain/recurring.js";
import { dueDateOf, isoDatePa, yearPa } from "../domain/time.js";
import { fiscalAllocation } from "../domain/totals.js";
import * as schema from "../infrastructure/db/index.js";
import { ELECTRONIC_INVOICE_PROVIDER, type ElectronicInvoiceProvider, type FiscalDocument, type PacOutcome } from "../infrastructure/pac/index.js";
import { creditNoteHtml } from "../infrastructure/pdf/credit-note.html.js";
import { invoiceHtml, serviceSectionOf } from "../infrastructure/pdf/invoice.html.js";

import { MethodsService } from "./methods.service.js";
import { PaymentsService } from "./payments.service.js";
import { termsOfRow } from "./subscriptions.service.js";
import { type FactDb, type FactTx, type FacturacionEnv, type Scope, fail, inScope, isPositive, links, m, neg, nextNumber, usd } from "./support.js";

type InvoiceRow = typeof schema.invoices.$inferSelect;
type CreditNoteRow = typeof schema.creditNotes.$inferSelect;
type DocKind = "factura" | "nota_credito";

const LEASE_MS = 2 * 60_000;
/** F3.2: technical errors retry after 5, 15, 60 minutes, then hourly. */
const BACKOFF_MIN = [5, 15, 60];
const backoff = (attempts: number) => (BACKOFF_MIN[attempts - 1] ?? 60) * 60_000;

/**
 * F3 (sweep stages 2–3): PAC submission (outside any transaction, leases), then PDF + emission. An invoice reaches
 * the customer and is charged only after the PAC authorized it and its PDF is stored (P13).
 */
@Injectable()
export class PacService {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ELECTRONIC_INVOICE_PROVIDER) private readonly pac: ElectronicInvoiceProvider,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(MethodsService) private readonly methods: MethodsService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get simulated(): boolean {
    return this.pac.simulated;
  }

  // ── stage 2: submissions ───────────────────────────────────────────────────

  async submitPac(now: Date, scope: Scope): Promise<number> {
    let n = 0;
    const invoices = await this.db
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.status, "borrador"),
          eq(schema.invoices.pacStatus, "pendiente"),
          or(isNull(schema.invoices.nextPacAt), lte(schema.invoices.nextPacAt, now)),
          inScope(schema.invoices.accountId, scope),
        ),
      )
      .orderBy(schema.invoices.issuedAt);
    for (const r of invoices) if (await this.submit("factura", r.id, now)) n++;
    const notes = await this.db
      .select({ id: schema.creditNotes.id })
      .from(schema.creditNotes)
      .innerJoin(schema.invoices, eq(schema.invoices.id, schema.creditNotes.invoiceId))
      .where(
        and(
          eq(schema.creditNotes.status, "borrador"),
          eq(schema.creditNotes.pacStatus, "pendiente"),
          or(isNull(schema.creditNotes.nextPacAt), lte(schema.creditNotes.nextPacAt, now)),
          isNotNull(schema.invoices.cufe),
          inScope(schema.creditNotes.accountId, scope),
        ),
      )
      .orderBy(schema.creditNotes.issuedAt);
    for (const r of notes) if (await this.submit("nota_credito", r.id, now)) n++;
    return n;
  }

  /** Claims one document (lease 2 min), assigns its fiscal number once, calls the PAC, writes the outcome. */
  async submit(kind: DocKind, id: string, now: Date): Promise<boolean> {
    const doc = await this.db.transaction(async (tx) => {
      const table = kind === "factura" ? schema.invoices : schema.creditNotes;
      const [row] = await tx
        .update(table)
        .set({ leaseUntil: new Date(Date.now() + LEASE_MS) })
        .where(and(eq(table.id, id), eq(table.pacStatus, "pendiente"), or(isNull(table.leaseUntil), lt(table.leaseUntil, new Date()))))
        .returning({ id: table.id, fiscalNumber: table.fiscalNumber });
      if (!row) return null;
      let fiscal = row.fiscalNumber;
      if (!fiscal) {
        const series = fiscalSeries(kind, this.env.PAC_POINT_OF_SALE);
        const seq = await nextNumber(tx, series);
        fiscal = fiscalNumber(seq);
        await tx.update(table).set({ fiscalNumber: fiscal }).where(eq(table.id, id));
      }
      return kind === "factura" ? this.invoiceDocument(tx, id, fiscal) : this.creditNoteDocument(tx, id, fiscal);
    });
    if (!doc) return false;
    let outcome: PacOutcome;
    try {
      outcome = await this.pac.issue(doc);
      if (outcome.status === "autorizado" && !this.pac.simulated && !outcome.cafePdf) outcome = { status: "error", message: "El PAC no devolvió el CAFE" };
    } catch (err) {
      outcome = { status: "error", message: err instanceof Error ? err.message.slice(0, 300) : "error del PAC" };
    }
    await this.applyResult(kind, id, outcome, now);
    return outcome.status === "autorizado";
  }

  private async receiverOf(tx: FactTx, accountId: string): Promise<FiscalDocument["receiver"]> {
    const [a] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    if (!a) throw new Error(`account ${accountId} not in account_rm`);
    return { ruc: a.ruc, dv: a.dv, name: a.company, email: a.billingEmail, kind: "contribuyente" };
  }

  private issuer(): FiscalDocument["issuer"] {
    const e = this.env;
    return { ruc: e.ISSUER_RUC, dv: e.ISSUER_DV, name: e.ISSUER_NAME, branch: e.PAC_BRANCH, pointOfSale: e.PAC_POINT_OF_SALE, address: e.ISSUER_ADDRESS };
  }

  /** §17 DGI: positive items with the discounts allocated by `fiscalAllocation`; negative lines never sent as items. */
  private items(lines: LineDraft[], rate: string): Pick<FiscalDocument, "items" | "discounts"> {
    const alloc = new Map(fiscalAllocation(lines, rate).map((a) => [a.ref, a]));
    return {
      items: lines
        .filter((l) => isPositive(l.amount))
        .map((l) => ({ code: l.code, description: l.description, qty: l.qty, unitPrice: l.unitPrice, amount: l.amount, discount: alloc.get(l.ref)?.discount ?? "0.00", itemItbms: alloc.get(l.ref)?.itbms ?? "0.00" })),
      discounts: lines.filter((l) => !isPositive(l.amount) && l.amount !== "0.00").map((l) => ({ description: l.description, amount: neg(l.amount) })),
    };
  }

  private async invoiceDocument(tx: FactTx, id: string, fiscal: string): Promise<FiscalDocument> {
    const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, id));
    if (!inv) throw new Error(`invoice ${id} missing`);
    const lines = (await tx.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, id))).map(toDraft);
    return {
      docKind: "factura",
      docId: inv.id,
      number: inv.number,
      issuedAt: inv.issuedAt.toISOString(),
      fiscalNumber: fiscal,
      issuer: this.issuer(),
      receiver: await this.receiverOf(tx, inv.accountId),
      currency: "USD",
      itbmsRate: inv.itbmsRate,
      ...this.items(lines, inv.itbmsRate),
      subtotal: m(inv.subtotal),
      discount: m(inv.discount),
      taxable: m(inv.taxable),
      itbms: m(inv.itbms),
      total: m(inv.total),
      paymentTerm: isPositive(m(inv.total)) ? "credito" : "contado",
      dueAt: inv.dueAt.toISOString(),
    };
  }

  private async creditNoteDocument(tx: FactTx, id: string, fiscal: string): Promise<FiscalDocument> {
    const [cn] = await tx.select().from(schema.creditNotes).where(eq(schema.creditNotes.id, id));
    if (!cn) throw new Error(`credit note ${id} missing`);
    const [inv] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, cn.invoiceId));
    if (!inv?.cufe) throw new Error(`invoice of credit note ${id} not authorized`);
    const cnLines = await tx.select().from(schema.creditNoteLines).where(eq(schema.creditNoteLines.creditNoteId, id));
    const invLines = await tx.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, inv.id));
    const lines: LineDraft[] = cnLines.map((l) => {
      const src = invLines.find((x) => x.id === l.invoiceLineId);
      const amount = m(l.amount);
      return {
        ref: l.ref,
        code: src?.code ?? "credito",
        description: l.description,
        qty: "1",
        unitPrice: amount,
        amount,
        source: src?.source ?? "plan",
        period: src?.period ?? undefined,
        componentId: src?.componentId ?? undefined,
        taxable: true,
      };
    });
    return {
      docKind: "nota_credito",
      docId: cn.id,
      number: cn.number,
      issuedAt: cn.issuedAt.toISOString(),
      fiscalNumber: fiscal,
      issuer: this.issuer(),
      receiver: await this.receiverOf(tx, cn.accountId),
      currency: "USD",
      itbmsRate: inv.itbmsRate,
      ...this.items(lines, inv.itbmsRate),
      subtotal: m(cn.subtotal),
      discount: m(cn.discount),
      taxable: m(cn.taxable),
      itbms: m(cn.itbms),
      total: m(cn.total),
      reference: { cufe: inv.cufe, number: inv.number, issuedAt: inv.issuedAt.toISOString() },
      paymentTerm: "contado",
    };
  }

  /** F3.2 (also the PAC webhook, F11): authorized → stored; rejected → `rechazada` + internal event once per code; error → backoff. */
  async applyResult(kind: DocKind, id: string, outcome: PacOutcome, now: Date): Promise<void> {
    let xmlKey: string | null = null;
    let cafeKey: string | null = null;
    if (outcome.status === "autorizado") {
      const [doc] = kind === "factura" ? await this.db.select().from(schema.invoices).where(eq(schema.invoices.id, id)) : await this.db.select().from(schema.creditNotes).where(eq(schema.creditNotes.id, id));
      if (!doc || doc.pacStatus === "autorizada") return;
      const base = `facturas/${yearPa(doc.issuedAt)}/${doc.number}`;
      try {
        await this.storage.put("facturas", `${base}.xml`, outcome.xml, "application/xml");
        xmlKey = `${base}.xml`;
        if (outcome.cafePdf) {
          await this.storage.put("facturas", `${base}.pdf`, outcome.cafePdf, "application/pdf");
          cafeKey = `${base}.pdf`;
        }
      } catch (err) {
        this.log.error({ err, id }, "storing the PAC XML/CAFE failed; authorization recorded, files retried at render");
      }
    }
    await this.db.transaction(async (tx) => {
      const table = kind === "factura" ? schema.invoices : schema.creditNotes;
      const [doc] = await tx.select().from(table).where(eq(table.id, id)).for("update");
      if (!doc || doc.pacStatus === "autorizada") return;
      const attempt = doc.pacAttempts + 1;
      await tx.insert(schema.pacAttempts).values({
        id: uuidv7(),
        docKind: kind,
        docId: id,
        attempt,
        outcome: outcome.status,
        code: outcome.status === "rechazado" ? outcome.code : null,
        message: outcome.status === "autorizado" ? null : outcome.message.slice(0, 500),
        simulated: this.pac.simulated,
        at: now,
      });
      if (outcome.status === "autorizado") {
        await tx
          .update(table)
          .set({
            pacStatus: "autorizada",
            pacAttempts: attempt,
            cufe: outcome.cufe,
            fiscalNumber: outcome.fiscalNumber,
            pacProtocol: outcome.protocol,
            qrUrl: outcome.qrUrl,
            pacSimulated: outcome.simulated,
            pacError: null,
            xmlKey,
            cafeKey,
            ...(cafeKey ? { pdfKey: cafeKey } : {}),
            nextPacAt: null,
            leaseUntil: null,
            updatedAt: new Date(),
          })
          .where(eq(table.id, id));
        return;
      }
      if (outcome.status === "rechazado") {
        await tx
          .update(table)
          .set({ status: "rechazada", pacStatus: "rechazada", pacAttempts: attempt, pacError: { code: outcome.code, message: outcome.message, at: now.toISOString() }, leaseUntil: null, updatedAt: new Date() })
          .where(eq(table.id, id));
        const prior = await tx
          .select({ id: schema.pacAttempts.id })
          .from(schema.pacAttempts)
          .where(and(eq(schema.pacAttempts.docId, id), eq(schema.pacAttempts.outcome, "rechazado"), eq(schema.pacAttempts.code, outcome.code)));
        if (prior.length <= 1) await this.rejected(tx, kind, doc, outcome.code, outcome.message, false, now);
        return;
      }
      await tx
        .update(table)
        .set({ pacAttempts: attempt, nextPacAt: new Date(now.getTime() + backoff(attempt)), pacError: { code: "error", message: outcome.message, at: now.toISOString() }, leaseUntil: null, updatedAt: new Date() })
        .where(eq(table.id, id));
      if (attempt === 3) await this.rejected(tx, kind, doc, "error_tecnico", outcome.message, true, now);
    });
  }

  private async rejected(tx: FactTx, kind: DocKind, doc: { id: string; number: string; accountId: string; correlationId: string }, code: string, message: string, retryable: boolean, now: Date): Promise<void> {
    const [a] = await tx.select({ company: schema.accountRm.company }).from(schema.accountRm).where(eq(schema.accountRm.accountId, doc.accountId));
    await this.outbox.enqueue(
      tx,
      DocumentoFiscalRechazado,
      { docKind: kind, docId: doc.id, number: doc.number, accountId: doc.accountId, ...(a ? { company: a.company } : {}), code: code.slice(0, 40), message: message.slice(0, 500), retryable, at: now.toISOString() },
      { correlationId: doc.correlationId, actor: { kind: "system" } },
    );
  }

  /** `POST /invoices/:id/pac/retry` (WB). */
  async retry(invoiceId: string, now = new Date()) {
    const [inv] = await this.db
      .update(schema.invoices)
      .set({ status: "borrador", pacStatus: "pendiente", nextPacAt: now, leaseUntil: null, updatedAt: new Date() })
      .where(and(eq(schema.invoices.id, invoiceId), eq(schema.invoices.status, "rechazada")))
      .returning();
    if (!inv) {
      const [exists] = await this.db.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
      if (!exists) throw fail.notFound("No encontramos esa factura.");
      throw fail.conflict("no_rechazada");
    }
    return { queued: true };
  }

  // ── stage 3: PDF + emission ────────────────────────────────────────────────

  async renderAndEmit(now: Date, scope: Scope): Promise<number> {
    let n = 0;
    const invoices = await this.db
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.status, "borrador"), eq(schema.invoices.pacStatus, "autorizada"), inScope(schema.invoices.accountId, scope)))
      .orderBy(schema.invoices.issuedAt);
    for (const r of invoices) {
      try {
        if (await this.emitInvoice(r.id, now)) n++;
      } catch (err) {
        this.log.error({ err, invoiceId: r.id }, "invoice PDF/emission failed; retried on the next sweep");
      }
    }
    const notes = await this.db
      .select({ id: schema.creditNotes.id })
      .from(schema.creditNotes)
      .where(and(eq(schema.creditNotes.status, "borrador"), eq(schema.creditNotes.pacStatus, "autorizada"), inScope(schema.creditNotes.accountId, scope)))
      .orderBy(schema.creditNotes.issuedAt);
    for (const r of notes) {
      try {
        if (await this.emitCreditNote(r.id, now)) n++;
      } catch (err) {
        this.log.error({ err, creditNoteId: r.id }, "credit note PDF/emission failed; retried on the next sweep");
      }
    }
    return n;
  }

  /** PDF (one Gotenberg render at a time) → Garage → `emitida` + `facturacion.factura.emitida`. */
  async emitInvoice(id: string, now: Date): Promise<boolean> {
    const [inv] = await this.db.select().from(schema.invoices).where(eq(schema.invoices.id, id));
    if (!inv || inv.status !== "borrador" || inv.pacStatus !== "autorizada" || !inv.cufe) return false;
    let pdfKey = inv.pdfKey;
    if (!pdfKey) {
      const html = invoiceHtml(await this.invoiceView(inv));
      const buf = await this.pdf.fromHtml(html);
      pdfKey = `facturas/${yearPa(inv.issuedAt)}/${inv.number}.pdf`;
      await this.storage.put("facturas", pdfKey, buf, "application/pdf");
    }
    const key = pdfKey;
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, id)).for("update");
      if (!row || row.status !== "borrador" || !row.cufe) return false;
      const zero = !isPositive(m(row.total));
      const method = zero ? undefined : await this.methods.defaultMethod(tx, row.accountId);
      const [account] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, row.accountId));
      await tx
        .update(schema.invoices)
        .set({ status: zero ? "pagada" : "emitida", pdfKey: key, ...(method ? { nextChargeAt: now } : {}), updatedAt: new Date() })
        .where(eq(schema.invoices.id, id));
      const lines = await tx.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, id)).orderBy(schema.invoiceLines.createdAt, schema.invoiceLines.ref);
      await this.outbox.enqueue(
        tx,
        FacturaEmitida,
        {
          invoiceId: row.id,
          number: row.number,
          ...(row.fiscalNumber ? { fiscalNumber: row.fiscalNumber } : {}),
          accountId: row.accountId,
          company: account?.company ?? "Cliente",
          kind: row.kind,
          ...(row.period ? { period: row.period } : {}),
          lines: lines.map((l) => ({
            code: l.code.slice(0, 40),
            description: l.description.slice(0, 300),
            qty: l.qty,
            unitPrice: usd(m(l.unitPrice)),
            amount: usd(m(l.amount)),
            source: l.source,
            ...(l.period ? { period: l.period } : {}),
          })),
          subtotal: usd(m(row.subtotal)),
          discount: usd(m(row.discount)),
          itbms: usd(m(row.itbms)),
          total: usd(m(row.total)),
          balance: usd(m(row.balance)),
          issuedAt: row.issuedAt.toISOString(),
          dueAt: row.dueAt.toISOString(),
          dueDate: isoDatePa(dueDateOf(row.dueAt)),
          cufe: row.cufe,
          pacSimulated: row.pacSimulated ?? true,
          pdfKey: key,
          link: links.invoice(this.env, row.id, row.publicToken),
          firstInvoice: row.firstInvoice,
          ...(row.guaranteeUntil ? { guaranteeUntil: row.guaranteeUntil.toISOString() } : {}),
          charge: method ? { mode: "automatico", gateway: method.gateway, methodLabel: method.label } : { mode: "manual" },
        },
        { correlationId: row.correlationId, actor: { kind: "system" } },
      );
      return true;
    });
  }

  async emitCreditNote(id: string, now: Date): Promise<boolean> {
    const [cn] = await this.db.select().from(schema.creditNotes).where(eq(schema.creditNotes.id, id));
    if (!cn || cn.status !== "borrador" || cn.pacStatus !== "autorizada" || !cn.cufe) return false;
    const [inv] = await this.db.select().from(schema.invoices).where(eq(schema.invoices.id, cn.invoiceId));
    if (!inv) return false;
    if (inv.status === "borrador") return false; // the invoice is emitted first
    // The refund rows are created at emission; the PDF prints what will be refunded (computed the same way).
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.creditNotes).where(eq(schema.creditNotes.id, id)).for("update");
      if (!row || row.status !== "borrador" || !row.cufe) return false;
      const refund = await this.payments.applyCreditNote(tx, row, now);
      let pdfKey = row.pdfKey;
      if (!pdfKey) {
        const html = creditNoteHtml(await this.creditNoteView(tx, row, inv, refund));
        const buf = await this.pdf.fromHtml(html);
        pdfKey = `facturas/${yearPa(row.issuedAt)}/${row.number}.pdf`;
        await this.storage.put("facturas", pdfKey, buf, "application/pdf");
      }
      await tx.update(schema.creditNotes).set({ status: "emitida", pdfKey, updatedAt: new Date() }).where(eq(schema.creditNotes.id, id));
      // Phase 5 (§19 B2): the credited invoice's stored balance after this note, read in the same transaction
      const [after] = await tx.select({ balance: schema.invoices.balance }).from(schema.invoices).where(eq(schema.invoices.id, inv.id));
      await this.outbox.enqueue(
        tx,
        NotaCreditoEmitida,
        {
          creditNoteId: row.id,
          number: row.number,
          ...(row.fiscalNumber ? { fiscalNumber: row.fiscalNumber } : {}),
          accountId: row.accountId,
          invoiceId: inv.id,
          invoiceNumber: inv.number,
          reason: row.reason,
          subtotal: usd(m(row.taxable)),
          itbms: usd(m(row.itbms)),
          total: usd(m(row.total)),
          ...(refund ? { refund: { amount: usd(refund.amount), channel: refund.channel, status: refund.status, ...(refund.methodLabel ? { methodLabel: refund.methodLabel } : {}) } } : {}),
          ...(after ? { invoiceBalanceAfter: usd(m(after.balance)) } : {}),
          cufe: row.cufe,
          pacSimulated: row.pacSimulated ?? true,
          pdfKey,
          link: links.invoice(this.env, inv.id, inv.publicToken),
          issuedAt: row.issuedAt.toISOString(),
        },
        { correlationId: row.correlationId, actor: { kind: "system" } },
      );
      return true;
    });
  }

  private async receiverView(db: FactDb | FactTx, accountId: string) {
    const [a] = await db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    return { company: a?.company ?? "Cliente", ruc: a?.ruc ?? "", dv: a?.dv ?? "" };
  }

  private pdfIssuer() {
    return { name: this.env.ISSUER_NAME, ruc: this.env.ISSUER_RUC, dv: this.env.ISSUER_DV, address: this.env.ISSUER_ADDRESS };
  }

  private async invoiceView(inv: InvoiceRow) {
    const lines = await this.db.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, inv.id)).orderBy(schema.invoiceLines.createdAt, schema.invoiceLines.ref);
    // P9: a waived installation is shown on the first invoice with its value (from the snapshot, never typed)
    let waived: string | null = null;
    if (inv.firstInvoice) {
      const subIds = [...new Set(lines.map((l) => l.subscriptionId).filter((x): x is string => !!x))];
      for (const sid of subIds) {
        const [s] = await this.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, sid));
        const t = s ? termsOfRow(s) : null;
        if (t?.installationWaived && t.installationValue && isPositive(t.installationValue)) waived = t.installationValue;
      }
    }
    return {
      issuer: this.pdfIssuer(),
      receiver: await this.receiverView(this.db, inv.accountId),
      number: inv.number,
      fiscalNumber: inv.fiscalNumber,
      issuedAt: inv.issuedAt,
      dueAt: inv.dueAt,
      itbmsRate: inv.itbmsRate,
      lines: lines.map((l) => ({ description: l.description, qty: l.qty, unitPrice: m(l.unitPrice), amount: m(l.amount), section: serviceSectionOf(l.ref, l.source) })),
      subtotal: m(inv.subtotal),
      discount: m(inv.discount),
      itbms: m(inv.itbms),
      total: m(inv.total),
      cufe: inv.cufe,
      qrUrl: inv.qrUrl,
      protocol: inv.pacProtocol,
      pacSimulated: inv.pacSimulated ?? true,
      firstInvoice: inv.firstInvoice,
      guaranteeUntil: inv.guaranteeUntil,
      waivedInstallationValue: waived,
      payLink: links.invoice(this.env, inv.id, inv.publicToken).url,
    };
  }

  private async creditNoteView(tx: FactTx, cn: CreditNoteRow, inv: InvoiceRow, refund: { amount: string; status: "pendiente" | "aprobado" | "manual" } | null) {
    const lines = await tx.select().from(schema.creditNoteLines).where(eq(schema.creditNoteLines.creditNoteId, cn.id));
    return {
      issuer: this.pdfIssuer(),
      receiver: await this.receiverView(tx, cn.accountId),
      number: cn.number,
      fiscalNumber: cn.fiscalNumber,
      issuedAt: cn.issuedAt,
      invoiceNumber: inv.number,
      invoiceCufe: inv.cufe,
      reason: cn.reason,
      itbmsRate: inv.itbmsRate,
      lines: lines.map((l) => ({ description: l.description, amount: m(l.amount) })),
      subtotal: m(cn.taxable),
      itbms: m(cn.itbms),
      total: m(cn.total),
      cufe: cn.cufe,
      qrUrl: cn.qrUrl,
      protocol: cn.pacProtocol,
      pacSimulated: cn.pacSimulated ?? true,
      refund: refund ? { amount: refund.amount, status: refund.status } : null,
      payLink: links.invoice(this.env, inv.id, inv.publicToken).url,
    };
  }

  /** PDF bytes of a document (staff or the customer's token page). */
  async pdfOf(key: string | null): Promise<Buffer> {
    if (!key) throw fail.notFound("El PDF todavía no está listo.");
    return this.storage.get("facturas", key);
  }
}

function toDraft(l: typeof schema.invoiceLines.$inferSelect): LineDraft {
  return {
    ref: l.ref,
    code: l.code,
    description: l.description,
    qty: l.qty,
    unitPrice: m(l.unitPrice),
    amount: m(l.amount),
    source: l.source,
    period: l.period ?? undefined,
    componentId: l.componentId ?? undefined,
    subscriptionId: l.subscriptionId ?? undefined,
    taxable: l.taxable,
  };
}
