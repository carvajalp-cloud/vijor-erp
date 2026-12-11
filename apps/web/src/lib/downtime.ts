/**
 * "¿Cuánto te cuesta una caída?" (2026-12-10): sales per hour × hours down per month, in integer cents. Pure and
 * browser-safe (no imports): the calculator is a client component and never sends the numbers anywhere.
 */

/** Upper bounds so a pasted huge number cannot overflow the integer cents: US$1,000,000 an hour, a whole month down. */
export const MAX_SALES_PER_HOUR = 1_000_000;
export const MAX_HOURS_PER_MONTH = 744;

/** "12,5" or "12.5" → 12.5; empty, negative or not a number → 0; capped at `max`. */
export function parseAmount(raw: string, max: number): number {
  const n = Number(raw.trim().replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(n, max);
}

/** Monthly loss in cents, rounded to the cent. */
export function downtimeLossCents(sales: string, hours: string): number {
  const s = parseAmount(sales, MAX_SALES_PER_HOUR);
  const h = parseAmount(hours, MAX_HOURS_PER_MONTH);
  return Math.round(s * h * 100);
}

/** "US$1,250" for whole amounts, "US$18.75" otherwise (thousands separated, like the rest of the site's figures). */
export function formatUsdCents(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return rest === 0 ? `US$${grouped}` : `US$${grouped}.${String(rest).padStart(2, "0")}`;
}
