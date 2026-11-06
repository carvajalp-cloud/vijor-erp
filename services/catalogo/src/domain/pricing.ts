import { Decimal } from "decimal.js";

/**
 * Pure pricing rules of the catalogue. No I/O, no clock: `at` is always injected,
 * so every rule is testable at the cent (brief §4: rules live in tested code).
 */

export interface PriceVersion {
  price: string; // decimal string, 2 dp
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

/** The price in force at `at`: latest `effectiveFrom <= at` that has not ended. */
export function priceAt(versions: readonly PriceVersion[], at: Date): string | null {
  let best: PriceVersion | undefined;
  for (const v of versions) {
    if (v.effectiveFrom > at) continue;
    if (v.effectiveTo && v.effectiveTo <= at) continue;
    if (!best || v.effectiveFrom > best.effectiveFrom) best = v;
  }
  return best ? new Decimal(best.price).toFixed(2) : null;
}

export interface PromotionState {
  active: boolean;
  cap: number;
  used: number;
  startsAt: Date;
  endsAt: Date | null;
}

/** "Free installation for the first N customers": available while active, in window and under the cap. */
export function promotionAvailable(p: PromotionState, at: Date): boolean {
  if (!p.active) return false;
  if (p.startsAt > at) return false;
  if (p.endsAt && p.endsAt <= at) return false;
  return p.used < p.cap;
}

export function promotionRemaining(p: PromotionState): number {
  return Math.max(0, p.cap - p.used);
}

/** What the site shows for installation: 0.00 while the promotion is available, else the fallback price. */
export function installationPrice(p: PromotionState, fallbackPrice: string, at: Date): string {
  return promotionAvailable(p, at) ? "0.00" : new Decimal(fallbackPrice).toFixed(2);
}

/** ITBMS line for a net amount, rounded half-up to the cent (Panamá: 7 %). */
export function tax(net: string, rate: string): string {
  return new Decimal(net).mul(new Decimal(rate)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/** Monthly support fee for a headcount: plan price + add-on per user above the plan's included users. */
export function monthlySupportFee(planPrice: string, includedUsers: number, users: number, extraUserPrice: string): string {
  const extra = Math.max(0, users - includedUsers);
  return new Decimal(planPrice).add(new Decimal(extraUserPrice).mul(extra)).toFixed(2);
}
