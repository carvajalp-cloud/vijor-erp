import { type PeriodBounds, periodBounds } from "./time.js";

/** The contract fields eligibility needs (a `contract_rm` row). */
export interface EligibilityContract {
  startAt: Date;
  endAt: Date;
  effectiveEndAt?: Date | null | undefined;
  status: string;
}

/**
 * A contract is in force at some instant of the period (D19): `startAt < end` and `(effectiveEndAt ?? endAt) > start`.
 * A cancellation is represented by `effectiveEndAt` (a cancelled contract without it ends at `endAt`); suspended
 * accounts are included.
 */
export function contractInForce(c: EligibilityContract, b: PeriodBounds): boolean {
  const until = c.effectiveEndAt ?? c.endAt;
  return c.startAt.getTime() < b.end.getTime() && until.getTime() > b.start.getTime();
}

/** An account gets the report of `period` when at least one of its contracts was in force in it. */
export function eligibleForPeriod(contracts: readonly EligibilityContract[], period: string): boolean {
  const b = periodBounds(period);
  return contracts.some((c) => contractInForce(c, b));
}
