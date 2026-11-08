import { Decimal } from "decimal.js";

/**
 * Money helpers (CONTRACT §8.2, copy of services/facturacion/src/domain/money.ts). Amounts in and out of the
 * domain are decimal strings with 2 dp (negatives allowed); `Decimal` is used only inside. Rounding: half-up
 * to the cent.
 */
export { Decimal };

export const d = (x: string | number): Decimal => new Decimal(x);

/** toDecimalPlaces(2, ROUND_HALF_UP).toFixed(2); a rounded zero is always "0.00" (never "-0.00"). */
export const money = (x: Decimal): string => {
  const r = x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return r.isZero() ? "0.00" : r.toFixed(2);
};

export function sumMoney(xs: readonly string[]): string {
  return money(xs.reduce((acc, x) => acc.add(x), d(0)));
}

/** a − b as money. */
export function subMoney(a: string, b: string): string {
  return money(d(a).sub(b));
}

/** > 0.00 */
export function isPositive(x: string): boolean {
  return d(x).gt(0);
}

/** Descending comparison of two decimal strings (for sorting). */
export function compareMoneyDesc(a: string, b: string): number {
  return d(b).comparedTo(a);
}
