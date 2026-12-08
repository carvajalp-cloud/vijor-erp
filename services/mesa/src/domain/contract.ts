/**
 * Contracts as mesa sees them (`contract_rm`, fed by clientes). Active at instant t =
 * start_at ≤ t and, for activo | por_vencer | renovado, effective_end_at null or > t; a
 * cancelado contract stays active until its effective_end_at (trap #46).
 */

/**
 * A3 (ADR-0017): "productos" = the contract row of the "Otros productos y servicios" lines. It never gives an SLA, visits
 * or a ticket contract: `pickContract` only picks soporte, then internet.
 */
/**
 * A4 (Phase 9): "servicios" = a 2027 services contract (managed services, no visits included, no SLA credit). It
 * gives a ticket contract after soporte and before internet.
 */
export const CONTRACT_KINDS = ["soporte", "internet", "productos", "servicios"] as const;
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

/** Phase 4 (P17): the account is suspended for non-payment (clientes status set from facturacion). */
export function serviceSuspended(status: AccountStatus | null | undefined): boolean {
  return status === "suspendido";
}

/** Phase 4 (§7.3): the internal note of a ticket opened while the account is suspended (the exemption's reason). */
export const SUSPENDED_TICKET_NOTE = "Cuenta suspendida por falta de pago: el ticket no tiene tiempo de atención hasta que se reactive.";
/** Phase 4 (§17 M4): the internal note written when the reactivation starts the ticket's clock. */
export const REACTIVATED_TICKET_NOTE = "Cuenta reactivada: el tiempo de atención corre desde la reactivación.";
/** Phase 4 (§7.3): the 409 `cuenta_suspendida` message of a visit request on a suspended account. */
export const SUSPENDED_VISIT_MESSAGE = "La cuenta está suspendida por falta de pago: no se agendan visitas hasta que se reactive.";
/** The machine code of every suspension answer and record (409 body, unpublished breach reason). */
export const SUSPENSION_REASON = "cuenta_suspendida";

/** `ticket_events.dedupe_key` of the suspension notes: one exemption note and one reactivation note per ticket. */
export const suspensionKeys = {
  exempt: (ticketId: string): string => `susp:${ticketId}:exento`,
  reactivated: (ticketId: string): string => `susp:${ticketId}:reactivado`,
} as const;

/** Phase 4 (§17 M4): a status change that restarts the clock of the tickets opened during the suspension. */
export function isReactivation(previous: AccountStatus | null | undefined, next: AccountStatus): boolean {
  return serviceSuspended(previous) && next === "activo";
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
  return activeOfKind(contracts, "soporte", at) ?? activeOfKind(contracts, "servicios", at) ?? activeOfKind(contracts, "internet", at);
}
