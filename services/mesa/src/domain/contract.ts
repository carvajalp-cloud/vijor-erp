/**
 * Contracts as mesa sees them (`contract_rm`, fed by clientes). Active at instant t =
 * start_at ≤ t and, for activo | por_vencer | renovado, effective_end_at null or > t; a
 * cancelado contract stays active until its effective_end_at (trap #46).
 */

export const CONTRACT_KINDS = ["soporte", "internet"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
export const CONTRACT_STATUSES = ["activo", "por_vencer", "renovado", "cancelado"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
/** `account_rm.status` (clientes account status). */
export const ACCOUNT_STATUSES = ["activo", "suspendido", "cancelado"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export interface ContractLike {
  contractId: string;
  kind: ContractKind;
  status: ContractStatus;
  startAt: Date;
  effectiveEndAt: Date | null;
  visitsIncluded: number;
}

export function isActiveContract(c: ContractLike, at: Date): boolean {
  if (c.startAt > at) return false;
  if (c.status === "cancelado") return c.effectiveEndAt !== null && c.effectiveEndAt > at;
  return c.effectiveEndAt === null || c.effectiveEndAt > at;
}

/** The newest-started active contract of one kind, or null. */
export function activeOfKind<T extends ContractLike>(contracts: readonly T[], kind: ContractKind, at: Date): T | null {
  let best: T | null = null;
  for (const c of contracts) {
    if (c.kind !== kind || !isActiveContract(c, at)) continue;
    if (best === null || c.startAt > best.startAt) best = c;
  }
  return best;
}

/** Active soporte first (newest start), else active internet; null when none. */
export function pickContract<T extends ContractLike>(contracts: readonly T[], at: Date): T | null {
  return activeOfKind(contracts, "soporte", at) ?? activeOfKind(contracts, "internet", at);
}
