import { activeAt } from "./lifecycle.js";

/**
 * Billable users of a support contract for a month (REQ-14, CONTRACT F12.3 and §6.8). monitoreo counts the devices;
 * the contracted users are the floor of the bill: billed = max(contracted, counted). Pure.
 */
export function userCountOutcome(contractUsers: number, counted: number): { billed: number; exceeds: boolean } {
  return { billed: Math.max(contractUsers, counted), exceeds: counted > contractUsers };
}

/**
 * `clientes.usuarios.actualizados` leaves only when the count exceeds the contract AND it is the first record of the
 * period or the counted value changed: the same count delivered twice (or recounted unchanged) publishes once.
 */
export function shouldPublishUserCount(contractUsers: number, counted: number, previousCounted: number | null): boolean {
  return userCountOutcome(contractUsers, counted).exceeds && previousCounted !== counted;
}

/** The contract that carries the user count: the newest support contract active at `at` (none → nothing is recorded). */
export function billingContractAt<
  C extends { kind: string; status: string; startAt: Date; effectiveEndAt: Date | null; createdAt: Date },
>(contracts: readonly C[], at: Date): C | undefined {
  return contracts
    .filter((c) => c.kind === "soporte" && activeAt(c, at))
    .sort((a, b) => b.startAt.getTime() - a.startAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime())[0];
}
