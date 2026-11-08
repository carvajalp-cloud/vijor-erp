import { Decimal } from "decimal.js";

/**
 * Money helpers (CONTRACT §8.1, copy of facturacion's `money.ts`). Amounts in and out of the domain are
 * decimal strings with 2 dp (negatives allowed); `Decimal` is used only inside. Rounding: half-up to the
 * cent. Entries copy event amounts; only the ITBMS mismatch check recomputes (never written back).
 */
export { Decimal };

export const d = (x: string | number | Decimal): Decimal => new Decimal(x);

/** toDecimalPlaces(2, ROUND_HALF_UP).toFixed(2); a rounded zero is always "0.00" (never "-0.00"). */
export const money = (x: Decimal | string | number): string => {
  const r = d(x).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return r.isZero() ? "0.00" : r.toFixed(2);
};

export const add = (a: string, b: string): string => money(d(a).add(b));
export const sub = (a: string, b: string): string => money(d(a).sub(b));
export const neg = (a: string): string => money(d(a).neg());
export const isZero = (a: string): boolean => d(a).isZero();
export const isPositive = (a: string): boolean => d(a).gt(0);
export const isNegative = (a: string): boolean => d(a).lt(0);
export const abs = (a: string): string => money(d(a).abs());
export const eq = (a: string, b: string): boolean => d(a).eq(b);

export function sumMoney(xs: readonly string[]): string {
  return money(xs.reduce((acc, x) => acc.add(x), d(0)));
}

/** A decimal string with at most 2 decimals ("12", "12.5", "-12.50"); no exponent, no spaces. */
export function isMoneyString(x: string): boolean {
  return /^-?\d+(\.\d{1,2})?$/.test(x);
}

/** money(base × rate), half-up (the ITBMS expected for a base). */
export function taxOf(base: string, rate: string): string {
  return money(d(base).mul(rate));
}
