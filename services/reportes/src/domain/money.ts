import { Decimal } from "decimal.js";

/**
 * Money and ratio helpers (CONTRACT §8.1). Amounts in and out of the domain are decimal strings with 2 dp; `Decimal`
 * is used only here. Rounding: half-up. The report never computes money beyond sums (D28).
 */
export { Decimal };

export const dec = (x: string | number): Decimal => new Decimal(x);

/** toDecimalPlaces(2, ROUND_HALF_UP).toFixed(2); a rounded zero is always "0.00" (never "-0.00"). */
export function fmt2(x: Decimal | string | number): string {
  const r = dec(x instanceof Decimal ? x.toString() : x).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return r.isZero() ? "0.00" : r.toFixed(2);
}

/** Σ of decimal strings as money ("0.00" for an empty list). */
export function sum(xs: readonly string[]): string {
  return fmt2(xs.reduce((acc, x) => acc.add(x), dec(0)));
}

/** a − b as money. */
export function minus(a: string, b: string): string {
  return fmt2(dec(a).sub(b));
}

export function isPositive(x: string): boolean {
  return dec(x).gt(0);
}

/** part / whole × 100, half-up to 1 decimal; null when whole is 0. */
export function percent1(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return dec(part).mul(100).div(whole).toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toNumber();
}

/** Mean of integers, half-up to an integer; null for an empty list. */
export function meanRounded(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  return xs
    .reduce((acc, x) => acc.add(x), dec(0))
    .div(xs.length)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber();
}
