import { d, Decimal, money } from "./money.js";
import type { LineSource } from "./recurring.js";
import { DAY_MS } from "./time.js";

/**
 * First-month guarantee and net crediting (CONTRACT P10, §5.8, §17 B1). A fiscal document is never voided after the
 * PAC authorized it: corrections are credit notes, net of the combo, never more than the invoice.
 */
export const GUARANTEE_DAYS = 30;

/** Same rule as clientes (≤ 30 × 24 h). */
export function withinGuarantee(startAt: Date, cancelledAt: Date): boolean {
  return cancelledAt.getTime() - startAt.getTime() <= GUARANTEE_DAYS * DAY_MS;
}

/** The monthly fee ("la mensualidad"): never the installation (O1) nor accepted extra visits (O2). */
export const GUARANTEE_SOURCES: readonly LineSource[] = ["plan", "usuarios_contratados", "usuarios_conteo", "conecta"];

export interface CreditableLine {
  id: string;
  ref: string;
  componentId: string | null;
  source: LineSource;
  period: string | null;
  amount: string;
  creditedAmount: string;
}

/** Positive lines of the guarantee sources for the given components, each with its remaining creditable amount. */
export function guaranteeCredit(lines: readonly CreditableLine[], componentIds: ReadonlySet<string>): { invoiceLineId: string; amount: string }[] {
  const out: { invoiceLineId: string; amount: string }[] = [];
  for (const l of lines) {
    if (!GUARANTEE_SOURCES.includes(l.source) || l.componentId === null || !componentIds.has(l.componentId)) continue;
    const left = d(l.amount).sub(d(l.creditedAmount).abs());
    if (left.gt(0)) out.push({ invoiceLineId: l.id, amount: money(left) });
  }
  return out;
}

/** The support lines a combo line reduces: `combo_conteo:X` → `conteo:X`; `combo:` → plan + contracted users of its component and period. */
function comboTargets(combo: CreditableLine, lines: readonly CreditableLine[]): CreditableLine[] {
  const m = /^combo_conteo:(.+)$/.exec(combo.ref);
  if (m) return lines.filter((l) => l.ref === `conteo:${m[1]}`);
  return lines.filter((l) => l.componentId === combo.componentId && l.period === combo.period && (l.source === "plan" || l.source === "usuarios_contratados"));
}

/**
 * §17 B1: NET crediting. Given the positive credits wanted (from guaranteeCredit / unservedCredit) on one invoice,
 * adds for each combo line (`combo:{componentId}:{period}`, `combo_conteo:…`) a NEGATIVE credit line =
 * money(combo × credited support ÷ support billed in that period) (half-up; never more than the combo's own remaining
 * amount), then caps: Σ net ≤ invoice taxable − already credited taxable (the positive lines are reduced from the
 * last one), and itbms = min(money(net × rate), invoice itbms − already credited itbms). Returns lines and totals.
 * A wanted id that is not an invoice line (e.g. a closing SLA credit, §17 H5) is kept as given, capped only by the invoice.
 */
export function creditNoteAllocation(x: {
  wanted: readonly { invoiceLineId: string; amount: string }[];
  invoiceLines: readonly CreditableLine[];
  invoice: { taxable: string; itbms: string; creditedTaxable: string; creditedItbms: string; itbmsRate: string };
}): { lines: { invoiceLineId: string; amount: string }[]; subtotal: string; discount: string; net: string; itbms: string; total: string } {
  const byId = new Map(x.invoiceLines.map((l) => [l.id, l]));
  const positive: { invoiceLineId: string; amount: Decimal }[] = [];
  const creditedOn = new Map<string, Decimal>();
  for (const w of x.wanted) {
    let a = d(w.amount);
    const l = byId.get(w.invoiceLineId);
    if (l) {
      const left = d(l.amount).sub(d(l.creditedAmount).abs()).sub(creditedOn.get(l.id) ?? 0);
      a = Decimal.min(a, left);
    }
    if (a.lte(0)) continue;
    creditedOn.set(w.invoiceLineId, (creditedOn.get(w.invoiceLineId) ?? d(0)).add(a));
    positive.push({ invoiceLineId: w.invoiceLineId, amount: a });
  }

  const negative: { invoiceLineId: string; amount: Decimal }[] = [];
  for (const c of x.invoiceLines) {
    if (c.source !== "combo" || !d(c.amount).lt(0)) continue;
    const targets = comboTargets(c, x.invoiceLines);
    const billed = targets.reduce((acc, t) => acc.add(t.amount), d(0));
    const credited = targets.reduce((acc, t) => acc.add(creditedOn.get(t.id) ?? 0), d(0));
    if (!billed.gt(0) || !credited.gt(0)) continue;
    const comboAbs = d(c.amount).abs();
    const left = comboAbs.sub(d(c.creditedAmount).abs());
    const share = Decimal.min(d(money(comboAbs.mul(credited).div(billed))), left);
    if (share.gt(0)) negative.push({ invoiceLineId: c.id, amount: share });
  }

  const room = d(x.invoice.taxable).sub(x.invoice.creditedTaxable);
  const zero = { lines: [], subtotal: "0.00", discount: "0.00", net: "0.00", itbms: "0.00", total: "0.00" };
  if (!room.gt(0) || positive.length === 0) return zero;
  const disc = negative.reduce((acc, n) => acc.add(n.amount), d(0));
  let excess = positive.reduce((acc, p) => acc.add(p.amount), d(0)).sub(disc).sub(room);
  for (let i = positive.length - 1; i >= 0 && excess.gt(0); i -= 1) {
    const p = positive[i];
    if (!p) continue;
    const cut = Decimal.min(p.amount, excess);
    p.amount = p.amount.sub(cut);
    excess = excess.sub(cut);
  }
  const kept = positive.filter((p) => p.amount.gt(0));
  const subtotal = kept.reduce((acc, p) => acc.add(p.amount), d(0));
  const net = subtotal.sub(disc);
  if (!net.gt(0)) return zero;
  const itbmsRoom = Decimal.max(0, d(x.invoice.itbms).sub(x.invoice.creditedItbms));
  const itbms = Decimal.min(d(money(net.mul(x.invoice.itbmsRate))), itbmsRoom);
  return {
    lines: [...kept.map((p) => ({ invoiceLineId: p.invoiceLineId, amount: money(p.amount) })), ...negative.map((n) => ({ invoiceLineId: n.invoiceLineId, amount: money(n.amount.neg()) }))],
    subtotal: money(subtotal),
    discount: money(disc),
    net: money(net),
    itbms: money(itbms),
    total: money(net.add(itbms)),
  };
}
