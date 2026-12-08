import { d, Decimal, money } from "./money.js";
import { SUPPORT_SOURCES, type LineDraft } from "./recurring.js";
import { servicesDiscountTargets } from "./services-billing.js";

/**
 * Invoice totals, credit application and the per-item fiscal allocation for the PAC (CONTRACT P4, P13, §5.6, §17.4).
 */
export interface Totals {
  subtotal: string;
  discount: string;
  taxable: string;
  itbms: string;
  total: string;
}

export class TotalsError extends Error {}

/**
 * subtotal = Σ positive lines; discount = −Σ negative lines (returned positive); taxable = Σ taxable lines
 * (= subtotal − discount when every line is taxable); itbms = money(taxable × rate); total = subtotal − discount + itbms.
 * Throws when taxable < 0. A 0.00 invoice is valid (§17 M9).
 */
export function totals(lines: readonly Pick<LineDraft, "amount" | "taxable">[], itbmsRate: string): Totals {
  let pos = d(0);
  let neg = d(0);
  let taxable = d(0);
  for (const l of lines) {
    const a = d(l.amount);
    if (a.gt(0)) pos = pos.add(a);
    else neg = neg.add(a.neg());
    if (l.taxable) taxable = taxable.add(a);
  }
  if (taxable.lt(0) || pos.lt(neg)) throw new TotalsError(`negative invoice: taxable ${taxable.toFixed(2)}`);
  const itbms = d(money(taxable.mul(itbmsRate)));
  return { subtotal: money(pos), discount: money(neg), taxable: money(taxable), itbms: money(itbms), total: money(pos.sub(neg).add(itbms)) };
}

/**
 * Credits (negative lines) applied in order while the running taxable stays ≥ 0.00; a credit that does not fit is
 * split: applied part (ref + ":p1") and carried remainder (positive amount, under the original ref).
 */
export function applyCredits(charges: readonly LineDraft[], credits: readonly LineDraft[]): { applied: LineDraft[]; carried: { ref: string; amount: string }[] } {
  let room = charges.reduce((acc, l) => (l.taxable ? acc.add(l.amount) : acc), d(0));
  const applied: LineDraft[] = [];
  const carried: { ref: string; amount: string }[] = [];
  for (const c of credits) {
    const want = d(c.amount).neg();
    if (want.lt(0)) throw new TotalsError(`credit ${c.ref} is not negative`);
    if (want.isZero()) continue;
    if (room.gte(want)) {
      applied.push(c);
      room = room.sub(want);
    } else if (room.gt(0)) {
      const part = money(room.neg());
      applied.push({ ...c, ref: `${c.ref}:p1`, amount: part, unitPrice: part, qty: "1" });
      carried.push({ ref: c.ref, amount: money(want.sub(room)) });
      room = d(0);
    } else {
      carried.push({ ref: c.ref, amount: money(want) });
    }
  }
  return { applied, carried };
}

/** Splits `amountCents` over `weights` (cents, all ≥ 0, Σ > 0) pro rata, largest remainder, ties to the earlier index. */
function largestRemainder(amountCents: Decimal, weights: readonly Decimal[]): Decimal[] {
  const total = weights.reduce((a, w) => a.add(w), d(0));
  const exact = weights.map((w) => amountCents.mul(w).div(total));
  const floors = exact.map((x) => x.floor());
  let left = amountCents.sub(floors.reduce((a, x) => a.add(x), d(0))).toNumber();
  const order = exact.map((x, i) => ({ i, frac: x.sub(x.floor()) })).sort((a, b) => b.frac.comparedTo(a.frac) || a.i - b.i);
  for (const o of order) {
    if (left <= 0) break;
    const f = floors[o.i];
    if (f !== undefined) floors[o.i] = f.add(1);
    left -= 1;
  }
  return floors;
}

const comboTargetRef = (ref: string): string | null => {
  const m = /^combo_conteo:(.+)$/.exec(ref);
  return m ? `conteo:${m[1]}` : null;
};

/**
 * §17 DGI: per-item ITBMS for the PAC. Discounts (combo, SLA credit) are allocated to the positive lines they reduce
 * (combo → its period's support lines pro rata; SLA credit → the support lines of the invoice pro rata; anything that
 * does not fit, or any other negative line, → every positive line), largest-remainder to the cent;
 * itemItbms = money(net × rate) per item; the last item absorbs the difference so Σ itemItbms = totals().itbms.
 */
export function fiscalAllocation(lines: readonly LineDraft[], itbmsRate: string): { ref: string; gross: string; discount: string; net: string; itbms: string; adjusted: boolean }[] {
  const t = totals(lines, itbmsRate);
  const items = lines.map((l, idx) => ({ l, idx })).filter((x) => d(x.l.amount).gt(0));
  const remaining = items.map((x) => d(x.l.amount).mul(100));
  const disc = items.map(() => d(0));

  const allocate = (cents: Decimal, targets: readonly number[]): Decimal => {
    const live = targets.filter((k) => (remaining[k] ?? d(0)).gt(0));
    if (live.length === 0 || cents.lte(0)) return cents;
    const room = live.reduce((a, k) => a.add(remaining[k] ?? 0), d(0));
    const take = Decimal.min(cents, room);
    const shares = take.eq(room) ? live.map((k) => remaining[k] ?? d(0)) : largestRemainder(take, live.map((k) => remaining[k] ?? d(0)));
    live.forEach((k, j) => {
      const s = shares[j] ?? d(0);
      remaining[k] = (remaining[k] ?? d(0)).sub(s);
      disc[k] = (disc[k] ?? d(0)).add(s);
    });
    return cents.sub(take);
  };

  const all = items.map((_, k) => k);
  const negatives = lines.filter((l) => d(l.amount).lt(0));
  // Combo lines first (tied to their lines), then everything else in invoice order.
  const ordered = [...negatives.filter((l) => l.source === "combo"), ...negatives.filter((l) => l.source !== "combo")];
  for (const n of ordered) {
    const cents = d(n.amount).neg().mul(100);
    let targets: number[];
    if (n.source === "combo") {
      const conteo = comboTargetRef(n.ref);
      targets = all.filter((k) => {
        const l = items[k]?.l;
        if (!l) return false;
        return conteo !== null ? l.ref === conteo : l.componentId === n.componentId && l.period === n.period && (l.source === "plan" || l.source === "usuarios_contratados");
      });
    } else if (n.source === "servicios") {
      // A4: a services discount reduces its own block (one-time or that month)
      targets = all.filter((k) => {
        const l = items[k]?.l;
        return !!l && servicesDiscountTargets(n, l);
      });
    } else if (n.source === "credito_sla") {
      targets = all.filter((k) => SUPPORT_SOURCES.includes(items[k]?.l.source ?? "combo"));
    } else {
      targets = all;
    }
    allocate(allocate(cents, targets), all);
  }

  const rate = d(itbmsRate);
  const out = items.map((x, k) => {
    const gross = d(x.l.amount);
    const discount = (disc[k] ?? d(0)).div(100);
    const net = gross.sub(discount);
    return { ref: x.l.ref, gross: money(gross), discount: money(discount), net: money(net), itbms: x.l.taxable ? money(net.mul(rate)) : "0.00", adjusted: false, taxable: x.l.taxable };
  });
  const diff = d(t.itbms).sub(out.reduce((a, o) => a.add(o.itbms), d(0)));
  if (!diff.isZero()) {
    let k = out.length - 1;
    while (k > 0 && !(out[k]?.taxable === true && d(out[k]?.net ?? 0).gt(0))) k -= 1;
    const o = out[k];
    if (o) {
      o.itbms = money(d(o.itbms).add(diff));
      o.adjusted = true;
    }
  }
  return out.map(({ taxable: _taxable, ...o }) => o);
}
