import { Decimal } from "decimal.js";

/**
 * Money helpers (CONTRACT §5.1). Amounts in and out of the domain are decimal strings with 2 dp
 * (negatives allowed); `Decimal` is used only inside. Rounding: half-up to the cent, the same rule as
 * `services/ventas/src/domain/quote.ts`.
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

/** > 0.00 */
export function isPositive(x: string): boolean {
  return d(x).gt(0);
}

/** The smaller / larger of two decimal strings, as money. */
export function minMoney(a: string, b: string): string {
  return money(Decimal.min(a, b));
}
export function maxMoney(a: string, b: string): string {
  return money(Decimal.max(a, b));
}

/** "10.00" → "10", "7.50" → "7.5" (percent shown to people). */
export function percentLabel(percent: string): string {
  return d(percent).toString();
}
