import { activeAt } from "./lifecycle.js";

/**
 * Billable users of a support contract for a month (REQ-14, CONTRACT F12.3 and §6.8). monitoreo counts the devices;
 * the contracted users are the floor of the bill: billed = max(contracted, counted). Pure.
 */
export function userCountOutcome(contractUsers: number, counted: number): { billed: number; exceeds: boolean } {
  return { billed: Math.max(contractUsers, counted), exceeds: counted > contractUsers };
}

/**
 * `clientes.usuarios.actualizados` leaves when the counted value of the period changed (a redelivery or an unchanged
 * recount publishes nothing) AND either the new count exceeds the contract, or the previous one did (Phase 4,
 * CONTRACT §7.2.5): a recount that falls back to the plan also publishes, so billing never keeps a stale higher count.
 */
export function shouldPublishUserCount(contractUsers: number, counted: number, previousCounted: number | null): boolean {
  return previousCounted !== counted && (counted > contractUsers || (previousCounted !== null && previousCounted > contractUsers));
}

/** The contract that carries the user count: the newest support contract active at `at` (none → nothing is recorded). */
export function billingContractAt<
  C extends { kind: string; status: string; startAt: Date; effectiveEndAt: Date | null; createdAt: Date },
>(contracts: readonly C[], at: Date): C | undefined {
  return contracts
    .filter((c) => c.kind === "soporte" && activeAt(c, at))
    .sort((a, b) => b.startAt.getTime() - a.startAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime())[0];
}
