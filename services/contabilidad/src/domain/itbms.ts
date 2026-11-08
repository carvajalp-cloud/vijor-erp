import type { Decimal } from "./money.js";
import { d, money, taxOf } from "./money.js";
import type { SourceDoc } from "./roles.js";
import { parseDate, parsePeriod, periodLabel, periodOfDate, periodsBetween } from "./time.js";

/**
 * ITBMS summary and per-document detail (CONTRACT §8.1.6, D14). Informative only: "pendiente revisión del
 * contador"; no tax due is computed and no form is named. Grouped by **posting period** so a closed month
 * never changes: block `mes` = documents posted in their own month, block `tardios` = documents posted
 * late in that month, one row per document month.
 */
export const ITBMS_NOTE =
  "Resumen informativo de lo facturado. Pendiente revisión del contador. No incluye el ITBMS de compras (crédito fiscal). El ITBMS incluido en las comisiones de cobro no se separa.";

export type ItbmsBlock = "mes" | "tardios";

export const ITBMS_BLOCK_LABELS: Readonly<Record<ItbmsBlock, string>> = {
  mes: "Documentos del mes",
  tardios: "Documentos tardíos",
};

/** "Documentos de octubre de 2026 registrados en noviembre de 2026" (tardíos), or "Documentos del mes". */
export function itbmsRowLabel(row: { block: ItbmsBlock; period: string; documentPeriod: string }): string {
  if (row.block === "mes") return ITBMS_BLOCK_LABELS.mes;
  return `Documentos de ${periodLabel(row.documentPeriod)} registrados en ${periodLabel(row.period)}`;
}

/** A posted source document (posted only: `ignorado`, `pendiente` and dismissed documents never reach here). */
export interface PostedDoc {
  doc: SourceDoc;
  postingPeriod: string;
  late: boolean;
  /** Panamá date of the document ("YYYY-MM-DD"). */
  documentDate: string;
  /** Third-party snapshot of the source document (name, RUC, DV; RUC/DV resolved by the application when pending). */
  thirdParty?: { name: string; ruc: string | null; dv: string | null } | undefined;
}

export interface ItbmsMismatch {
  number: string;
  base: string;
  recorded: string;
  expected: string;
}

export interface ItbmsMonth {
  period: string;
  block: ItbmsBlock;
  documentPeriod: string;
  invoicedBase: string;
  invoicedItbms: string;
  creditedBase: string;
  creditedItbms: string;
  netBase: string;
  netItbms: string;
  withheldByCard: string;
  withheldByCustomers: string;
  documents: number;
  simulatedDocuments: number;
  mismatches: ItbmsMismatch[];
}

/** Base gravable of an invoice = subtotal − discount (every Phase-4 line is taxable). */
function invoiceBase(doc: Extract<SourceDoc, { kind: "factura" }>): string {
  return money(d(doc.subtotal).sub(doc.discount));
}

interface Acc {
  invoicedBase: Decimal;
  invoicedItbms: Decimal;
  creditedBase: Decimal;
  creditedItbms: Decimal;
  withheldByCard: Decimal;
  withheldByCustomers: Decimal;
  documents: number;
  simulatedDocuments: number;
  mismatches: ItbmsMismatch[];
}

const emptyAcc = (): Acc => ({
  invoicedBase: d(0),
  invoicedItbms: d(0),
  creditedBase: d(0),
  creditedItbms: d(0),
  withheldByCard: d(0),
  withheldByCustomers: d(0),
  documents: 0,
  simulatedDocuments: 0,
  mismatches: [],
});

function inRange(p: PostedDoc, from: string, to: string): boolean {
  return p.postingPeriod >= from && p.postingPeriod <= to;
}

/**
 * Monthly summary over posted documents with posting period in [from, to]: one `mes` row per period of the
 * range (zeros included) and one `tardios` row per (period, document month) of late documents. Mismatches
 * (`itbms ≠ money(base × rate)`, never corrected) only for invoices dated on or after `rateSince`.
 * Simulated documents are counted apart; the application decides whether to pass them (never in prod).
 */
export function itbmsSummary(docs: readonly PostedDoc[], from: string, to: string, rate: string, rateSince: string): ItbmsMonth[] {
  parseDate(rateSince);
  const groups = new Map<string, { period: string; block: ItbmsBlock; documentPeriod: string; acc: Acc }>();
  for (const period of periodsBetween(from, to)) groups.set(`${period}|mes|${period}`, { period, block: "mes", documentPeriod: period, acc: emptyAcc() });
  for (const p of docs) {
    if (!inRange(p, from, to)) continue;
    const documentPeriod = p.late ? periodOfDate(p.documentDate) : p.postingPeriod;
    const block: ItbmsBlock = p.late ? "tardios" : "mes";
    const key = `${p.postingPeriod}|${block}|${documentPeriod}`;
    let g = groups.get(key);
    if (!g) {
      g = { period: p.postingPeriod, block, documentPeriod, acc: emptyAcc() };
      groups.set(key, g);
    }
    const a = g.acc;
    a.documents += 1;
    if (p.doc.simulated) a.simulatedDocuments += 1;
    const doc = p.doc;
    if (doc.kind === "factura") {
      const base = invoiceBase(doc);
      a.invoicedBase = a.invoicedBase.add(base);
      a.invoicedItbms = a.invoicedItbms.add(doc.itbms);
      const expected = taxOf(base, rate);
      if (p.documentDate >= rateSince && !d(expected).eq(doc.itbms)) a.mismatches.push({ number: doc.number, base, recorded: money(doc.itbms), expected });
    } else if (doc.kind === "nota_credito") {
      a.creditedBase = a.creditedBase.add(doc.subtotal);
      a.creditedItbms = a.creditedItbms.add(doc.itbms);
    } else if (doc.kind === "pago") {
      if (doc.paymentKind === "retencion") a.withheldByCustomers = a.withheldByCustomers.add(doc.amount);
      else a.withheldByCard = a.withheldByCard.add(doc.withheld);
    }
  }
  const blockOrder = (b: ItbmsBlock): number => (b === "mes" ? 0 : 1);
  return [...groups.values()]
    .sort((x, y) => (x.period !== y.period ? (x.period < y.period ? -1 : 1) : blockOrder(x.block) - blockOrder(y.block) || (x.documentPeriod < y.documentPeriod ? -1 : x.documentPeriod > y.documentPeriod ? 1 : 0)))
    .map(({ period, block, documentPeriod, acc: a }) => ({
      period,
      block,
      documentPeriod,
      invoicedBase: money(a.invoicedBase),
      invoicedItbms: money(a.invoicedItbms),
      creditedBase: money(a.creditedBase),
      creditedItbms: money(a.creditedItbms),
      netBase: money(a.invoicedBase.sub(a.creditedBase)),
      netItbms: money(a.invoicedItbms.sub(a.creditedItbms)),
      withheldByCard: money(a.withheldByCard),
      withheldByCustomers: money(a.withheldByCustomers),
      documents: a.documents,
      simulatedDocuments: a.simulatedDocuments,
      mismatches: [...a.mismatches].sort((x, y) => (x.number < y.number ? -1 : x.number > y.number ? 1 : 0)),
    }));
}

export interface ItbmsDetailRow {
  date: string;
  kindLabel: "Factura" | "Nota de crédito";
  number: string;
  fiscalNumber: string | null;
  cufe: string | null;
  company: string;
  ruc: string | null;
  dv: string | null;
  base: string;
  itbms: string;
  total: string;
  /** money(base × rate) for documents dated on or after `rateSince`; null before it (the events carry no rate). */
  expectedItbms: string | null;
  difference: string | null;
  simulated: boolean;
  postingPeriod: string;
  late: boolean;
}

/** One row per invoice and credit note posted in [from, to] (M12); credit notes with negative base/ITBMS/total. */
export function itbmsDetail(docs: readonly PostedDoc[], from: string, to: string, rate: string, rateSince: string): ItbmsDetailRow[] {
  parsePeriod(from);
  parsePeriod(to);
  parseDate(rateSince);
  const rows: ItbmsDetailRow[] = [];
  for (const p of docs) {
    if (!inRange(p, from, to)) continue;
    const doc = p.doc;
    if (doc.kind !== "factura" && doc.kind !== "nota_credito") continue;
    const sign = doc.kind === "factura" ? 1 : -1;
    const rawBase = doc.kind === "factura" ? invoiceBase(doc) : money(doc.subtotal);
    const base = money(d(rawBase).mul(sign));
    const itbms = money(d(doc.itbms).mul(sign));
    const checked = p.documentDate >= rateSince;
    const expected = checked ? money(d(taxOf(rawBase, rate)).mul(sign)) : null;
    rows.push({
      date: p.documentDate,
      kindLabel: doc.kind === "factura" ? "Factura" : "Nota de crédito",
      number: doc.number,
      fiscalNumber: doc.fiscalNumber ?? null,
      cufe: doc.cufe ?? null,
      company: p.thirdParty?.name ?? (doc.kind === "factura" ? doc.customerName : ""),
      ruc: p.thirdParty?.ruc ?? null,
      dv: p.thirdParty?.dv ?? null,
      base,
      itbms,
      total: money(d(doc.total).mul(sign)),
      expectedItbms: expected,
      difference: expected === null ? null : money(d(itbms).sub(expected)),
      simulated: doc.simulated,
      postingPeriod: p.postingPeriod,
      late: p.late,
    });
  }
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return rows.sort((x, y) => cmp(x.postingPeriod, y.postingPeriod) || cmp(x.date, y.date) || cmp(x.number, y.number));
}
