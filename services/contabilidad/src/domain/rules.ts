import type { CreditNoteReason, InvoiceLineSource, PaymentChannel } from "@vijor/events";

import type { Decimal } from "./money.js";
import { d, isMoneyString, money } from "./money.js";
import { roleOrder } from "./roles.js";
import type { DraftLine, DraftResult, EntryDraft, Role, SourceDoc } from "./roles.js";

/**
 * Posting rules (CONTRACT §8.1.2, D6). Pure: a source document → a draft entry in roles. Amounts are
 * copied from the event, never recomputed. Lines are aggregated by (role, side) in `ROLES` order (debit
 * before credit inside a role; the same role on both sides is never netted); 0.00 lines are dropped.
 */
/** Positive invoice line source → revenue role. `combo` and `credito_sla` are discounts (always negative). */
export const REVENUE_ROLE: Readonly<Partial<Record<InvoiceLineSource, Role>>> = {
  plan: "ingreso_soporte",
  usuarios_contratados: "ingreso_soporte",
  usuarios_conteo: "ingreso_soporte",
  conecta: "ingreso_conecta",
  instalacion: "ingreso_instalacion",
  visita_extra: "ingreso_visitas",
  terminacion: "ingreso_terminacion",
  // A3: other products and services (one-time and monthly lines)
  productos: "ingreso_productos",
  // A4: 2027 services (monthly and one-time); the resold Internet Vijor goes to ingreso_conecta (`revenueRoleOf`)
  servicios: "ingreso_servicios",
};

/** A4: the revenue role of a positive line; resold internet (Vijor and empresarial, concession ASEP No. 500) is Conecta revenue. */
export function revenueRoleOf(l: { source: InvoiceLineSource; code?: string | undefined }): Role | undefined {
  if (l.source === "servicios" && (l.code === "internet_vijor" || l.code === "internet_empresarial")) return "ingreso_conecta";
  return REVENUE_ROLE[l.source];
}

/** Negative invoice line source → discount role. */
export function discountRole(source: InvoiceLineSource): Role {
  if (source === "combo") return "descuento_combo";
  if (source === "credito_sla") return "credito_sla";
  return "descuento_otros";
}

/** Funds role by payment channel (where the money waits until the gateway settles, or the bank). */
export const FUNDS_ROLE: Readonly<Record<PaymentChannel, Role>> = {
  tarjeta: "por_liquidar_tarjeta",
  ach: "por_liquidar_ach",
  yappy: "por_liquidar_yappy",
  manual: "banco_principal",
};

/** Credit-note reason → contra-revenue role. */
export const CREDIT_NOTE_ROLE: Readonly<Record<CreditNoteReason, Role>> = {
  garantia: "nc_garantia",
  terminacion: "nc_terminacion",
  ajuste: "nc_ajuste",
  credito_sla: "nc_credito_sla",
};

/** Channel labels inside descriptions (es-PA). */
export const CHANNEL_LABELS: Readonly<Record<PaymentChannel, string>> = {
  tarjeta: "tarjeta",
  ach: "ACH",
  yappy: "Yappy",
  manual: "manual",
};

/** Credit-note reason labels inside descriptions (es-PA). */
export const REASON_LABELS: Readonly<Record<CreditNoteReason, string>> = {
  garantia: "garantía del primer mes",
  terminacion: "terminación",
  ajuste: "ajuste",
  credito_sla: "crédito por SLA",
};

export const REVERSAL_PREFIX = "Reverso: ";

type Side = "debit" | "credit";
interface RawLine {
  role: Role;
  side: Side;
  amount: string;
  description: string;
}

function invalid(detail: string): DraftResult {
  return { ok: false, code: "datos_invalidos", detail };
}

function badAmounts(values: Record<string, string>): string | null {
  for (const [name, v] of Object.entries(values)) if (!isMoneyString(v)) return `${name} no es un importe válido`;
  return null;
}

function negatives(values: Record<string, string>): string | null {
  for (const [name, v] of Object.entries(values)) if (d(v).lt(0)) return `${name} es negativo`;
  return null;
}

/** Aggregates by (role, side), drops zero lines, orders by ROLES then debit before credit. */
function build(raw: readonly RawLine[]): DraftResult {
  const acc = new Map<string, { role: Role; side: Side; sum: Decimal; description: string }>();
  for (const r of raw) {
    const k = `${r.role}|${r.side}`;
    const cur = acc.get(k);
    if (cur) cur.sum = cur.sum.add(r.amount);
    else acc.set(k, { role: r.role, side: r.side, sum: d(r.amount), description: r.description });
  }
  const lines: DraftLine[] = [...acc.values()]
    .filter((x) => !x.sum.isZero())
    .sort((a, b) => roleOrder(a.role) - roleOrder(b.role) || (a.side === b.side ? 0 : a.side === "debit" ? -1 : 1))
    .map((x) => ({
      role: x.role,
      debit: x.side === "debit" ? money(x.sum) : "0.00",
      credit: x.side === "credit" ? money(x.sum) : "0.00",
      description: x.description,
    }));
  const first = lines[0];
  if (!first) return { ok: false, code: "importe_cero", detail: "Todas las líneas del documento son 0.00." };
  const draft: EntryDraft = { memo: first.description, lines };
  return { ok: true, draft };
}

function draftInvoice(doc: Extract<SourceDoc, { kind: "factura" }>): DraftResult {
  const totals = { subtotal: doc.subtotal, discount: doc.discount, itbms: doc.itbms, total: doc.total };
  const bad = badAmounts({ ...totals, ...Object.fromEntries(doc.lines.map((l, i) => [`línea ${i + 1}`, l.amount])) });
  if (bad) return invalid(bad);
  const neg = negatives(totals);
  if (neg) return invalid(neg);
  const description = `Factura ${doc.number} · ${doc.customerName}`;
  const raw: RawLine[] = [{ role: "cxc_clientes", side: "debit", amount: doc.total, description }];
  let positive = d(0);
  let discount = d(0);
  for (const l of doc.lines) {
    const amount = d(l.amount);
    if (amount.lt(0)) {
      discount = discount.add(amount.abs());
      raw.push({ role: discountRole(l.source), side: "debit", amount: money(amount.abs()), description });
    } else {
      const role = revenueRoleOf(l);
      if (!role) {
        if (amount.isZero()) continue;
        return invalid(`La línea de origen ${l.source} debe ser un descuento (negativa).`);
      }
      positive = positive.add(amount);
      raw.push({ role, side: "credit", amount: l.amount, description });
    }
  }
  raw.push({ role: "itbms_por_pagar", side: "credit", amount: doc.itbms, description });
  if (!positive.eq(doc.subtotal)) return invalid(`Las líneas positivas suman ${money(positive)} y el subtotal es ${money(doc.subtotal)}.`);
  if (!discount.eq(doc.discount)) return invalid(`Los descuentos suman ${money(discount)} y el descuento es ${money(doc.discount)}.`);
  const expectedTotal = d(doc.subtotal).sub(doc.discount).add(doc.itbms);
  if (!expectedTotal.eq(doc.total)) return invalid(`Subtotal − descuento + ITBMS = ${money(expectedTotal)} y el total es ${money(doc.total)}.`);
  return build(raw);
}

function draftPayment(doc: Extract<SourceDoc, { kind: "pago" }>): DraftResult {
  const values = { amount: doc.amount, fee: doc.fee, withheld: doc.withheld };
  const bad = badAmounts(values) ?? negatives(values);
  if (bad) return invalid(bad);
  if (doc.paymentKind === "retencion") {
    if (!d(doc.fee).isZero() || !d(doc.withheld).isZero()) return invalid("Una retención no lleva comisión ni ITBMS retenido por el adquirente.");
    const description = `Pago de ${doc.number} (retención de ITBMS)`;
    return build([
      { role: "itbms_retenido_clientes", side: "debit", amount: doc.amount, description },
      { role: "cxc_clientes", side: "credit", amount: doc.amount, description },
    ]);
  }
  const channel = CHANNEL_LABELS[doc.channel];
  const funds = FUNDS_ROLE[doc.channel];
  const pay = `Pago de ${doc.number} (${channel})`;
  const fee = `Comisión estimada de cobro (${channel})`;
  const withheld = "ITBMS retenido por el adquirente";
  return build([
    { role: funds, side: "debit", amount: doc.amount, description: pay },
    { role: "cxc_clientes", side: "credit", amount: doc.amount, description: pay },
    { role: "comisiones_cobro", side: "debit", amount: doc.fee, description: fee },
    { role: funds, side: "credit", amount: doc.fee, description: fee },
    { role: "itbms_retenido_tarjeta", side: "debit", amount: doc.withheld, description: withheld },
    { role: funds, side: "credit", amount: doc.withheld, description: withheld },
  ]);
}

function draftCreditNote(doc: Extract<SourceDoc, { kind: "nota_credito" }>): DraftResult {
  const values = { subtotal: doc.subtotal, itbms: doc.itbms, total: doc.total };
  const bad = badAmounts(values) ?? negatives(values);
  if (bad) return invalid(bad);
  const expected = d(doc.subtotal).add(doc.itbms);
  if (!expected.eq(doc.total)) return invalid(`Subtotal + ITBMS = ${money(expected)} y el total es ${money(doc.total)}.`);
  const description = `Nota de crédito ${doc.number} (${REASON_LABELS[doc.reason]})`;
  return build([
    { role: CREDIT_NOTE_ROLE[doc.reason], side: "debit", amount: doc.subtotal, description },
    { role: "itbms_por_pagar", side: "debit", amount: doc.itbms, description },
    { role: "cxc_clientes", side: "credit", amount: doc.total, description },
  ]);
}

function draftRefund(doc: Extract<SourceDoc, { kind: "reembolso" }>): DraftResult {
  const bad = badAmounts({ amount: doc.amount }) ?? negatives({ amount: doc.amount });
  if (bad) return invalid(bad);
  // aprobado: the gateway returned the money. manual / rechazado: the debt to the customer is real but no
  // cash has left yet → liability "Reembolsos por pagar a clientes" (D6, M10).
  const paid = doc.status === "aprobado";
  const description = paid ? `Reembolso de ${doc.number}` : `Reembolso de ${doc.number} pendiente de pago manual`;
  return build([
    { role: "cxc_clientes", side: "debit", amount: doc.amount, description },
    { role: paid ? FUNDS_ROLE[doc.channel] : "reembolsos_por_pagar", side: "credit", amount: doc.amount, description },
  ]);
}

/** A2: the carrier's early-termination penalty Vijor bears (first-month guarantee): cost vs payable to the carrier. */
function draftAbsorbedCost(doc: Extract<SourceDoc, { kind: "costo_operador" }>): DraftResult {
  const bad = badAmounts({ amount: doc.amount }) ?? negatives({ amount: doc.amount });
  if (bad) return invalid(bad);
  const description = `Penalidad del operador absorbida · ${doc.number}${doc.reference ? ` (${doc.reference})` : ""}`;
  return build([
    { role: "gasto_penalidad_operador", side: "debit", amount: doc.amount, description },
    { role: "cxp_operadores", side: "credit", amount: doc.amount, description },
  ]);
}

/**
 * Gastos: the expense (pre-ITBMS) and the ITBMS paid (crédito fiscal) against how it was paid (bank, card, cash or
 * payable to the supplier). subtotal + itbms must equal total.
 */
export function draftExpense(doc: Extract<SourceDoc, { kind: "gasto" }>): DraftResult {
  const amounts = { subtotal: doc.subtotal, itbms: doc.itbms, total: doc.total };
  const bad = badAmounts(amounts) ?? negatives(amounts);
  if (bad) return invalid(bad);
  if (!d(doc.subtotal).add(doc.itbms).eq(d(doc.total))) return invalid("subtotal + ITBMS no da el total");
  const description = `Gasto · ${doc.supplierName} · ${doc.description}`.slice(0, 300);
  return build([
    { role: doc.category, side: "debit", amount: doc.subtotal, description },
    { role: "itbms_compras", side: "debit", amount: doc.itbms, description },
    { role: doc.paidWith, side: "credit", amount: doc.total, description },
  ]);
}

export function draftFor(doc: SourceDoc): DraftResult {
  switch (doc.kind) {
    case "factura":
      return draftInvoice(doc);
    case "pago":
      return draftPayment(doc);
    case "nota_credito":
      return draftCreditNote(doc);
    case "reembolso":
      return draftRefund(doc);
    case "costo_operador":
      return draftAbsorbedCost(doc);
    case "gasto":
      return draftExpense(doc);
  }
}

/**
 * Mirror lines (D12): debit ↔ credit per line, same roles/accounts; description prefixed "Reverso: ".
 * Reversing a reversal strips the prefix, so reversing twice returns the original lines.
 */
export function reversalOf<T extends { debit: string; credit: string; description: string }>(lines: readonly T[]): T[] {
  return lines.map((l) => ({
    ...l,
    debit: l.credit,
    credit: l.debit,
    description: l.description.startsWith(REVERSAL_PREFIX) ? l.description.slice(REVERSAL_PREFIX.length) : `${REVERSAL_PREFIX}${l.description}`,
  }));
}
