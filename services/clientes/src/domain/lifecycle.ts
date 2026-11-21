/**
 * Contract lifecycle rules (brief §7: 12-month contract, 60-day notice, auto-renewal,
 * first-month guarantee). Pure functions over dates; the service injects `now`.
 */
export const NOTICE_DAYS = 60;
export const GUARANTEE_DAYS = 30;
export const DEFAULT_SLA = { responseMin: 120, onsiteNextBusinessDay: true } as const;
/** Statuses that still bind the customer: "renovado" is open (trap #46); only "cancelado" closes a contract (at its effective end). */
export const OPEN_CONTRACT_STATUSES = ["activo", "por_vencer", "renovado"] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Active contract at instant t (CONTRACT §0): an open status, already started, and not past its effective end. */
export function activeAt(c: { status: string; startAt: Date; effectiveEndAt: Date | null }, at: Date): boolean {
  if (!(OPEN_CONTRACT_STATUSES as readonly string[]).includes(c.status)) return false;
  if (c.startAt.getTime() > at.getTime()) return false;
  return c.effectiveEndAt === null || c.effectiveEndAt.getTime() > at.getTime();
}

export function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last));
  return out;
}

export function daysLeft(endAt: Date, now: Date): number {
  return Math.ceil((endAt.getTime() - now.getTime()) / DAY_MS);
}

/**
 * The 60-day notice is due once, when the end is within NOTICE_DAYS and still in the future. A3: a contract that does
 * not renew (`autoRenew` false: a "productos" row with only one-time lines) gets no renewal notice.
 */
export function noticeDue(c: { endAt: Date; noticeSentAt: Date | null; status: string; autoRenew?: boolean | undefined }, now: Date): boolean {
  if (c.status !== "activo" && c.status !== "renovado") return false;
  if (c.autoRenew === false) return false;
  if (c.noticeSentAt) return false;
  const left = daysLeft(c.endAt, now);
  return left <= NOTICE_DAYS && left >= 0;
}

/** Auto-renew at the end of term unless cancelled; the new end is a full term after the old end. */
export function renewalDue(c: { endAt: Date; autoRenew: boolean; status: string }, now: Date): boolean {
  if (!c.autoRenew) return false;
  if (c.status === "cancelado") return false;
  return c.endAt.getTime() <= now.getTime();
}

/**
 * A3 (ADR-0017): an open contract that does not renew reached the end of its term → it ends there (exit
 * `no_renovacion`, no charge). Only a "productos" row with only one-time lines is open with `autoRenew` false; a
 * cancellation sets `autoRenew` false together with `cancelado`.
 */
export function expiryDue(c: { endAt: Date; autoRenew: boolean; status: string }, now: Date): boolean {
  if (c.autoRenew) return false;
  if (!(OPEN_CONTRACT_STATUSES as readonly string[]).includes(c.status)) return false;
  return c.endAt.getTime() <= now.getTime();
}

/** A3: a "productos" row renews only when one of its lines is monthly. */
export function itemsAutoRenew(items: readonly { billing: "unico" | "mensual" }[]): boolean {
  return items.some((i) => i.billing === "mensual");
}

export function renew(c: { endAt: Date; termMonths: number }): Date {
  return addMonths(c.endAt, c.termMonths);
}

/** Cancellation within 30 days of the start → the first month is not charged (billing issues the credit). */
export function withinGuarantee(startAt: Date, cancelledAt: Date): boolean {
  return cancelledAt.getTime() - startAt.getTime() <= GUARANTEE_DAYS * DAY_MS;
}

/** Service ends at the end of the current term, or immediately inside the guarantee. */
export function effectiveEnd(c: { startAt: Date; endAt: Date }, cancelledAt: Date): Date {
  return withinGuarantee(c.startAt, cancelledAt) ? cancelledAt : c.endAt;
}

/** The stored facts that say whether a contract still binds the customer. */
export interface ContractTerm {
  status: string;
  effectiveEndAt: Date | null;
  withinGuarantee: boolean | null;
}

/**
 * The contract still binds the customer at `at`: an open status, or a cancellation outside the guarantee whose
 * effective end (the end of the term, `effectiveEnd`) is still ahead. A cancellation inside the guarantee ends the
 * service at once, whatever instant it is compared with: two cancellations committed concurrently may carry their
 * `now` in either order. mesa reads a cancelled contract the same way (trap #46).
 */
export function inForceAt(c: ContractTerm, at: Date): boolean {
  if ((OPEN_CONTRACT_STATUSES as readonly string[]).includes(c.status)) return true;
  if (c.status !== "cancelado" || c.withinGuarantee === true || c.effectiveEndAt === null) return false;
  return c.effectiveEndAt.getTime() > at.getTime();
}

/**
 * The account's service ended at `at`: it has contracts and none is in force any more. Only then does the account
 * become `cancelado`: mesa, integraciones (Vijor NetOps) and notificaciones gate the service on the account status (N14, N36, trap #45),
 * so a customer who cancels outside the guarantee keeps the service until the end of the term.
 */
export function serviceEnded(contracts: readonly ContractTerm[], at: Date): boolean {
  return contracts.length > 0 && !contracts.some((c) => inForceAt(c, at));
}

/* ------------------------------------------------------------------------------------------------------------------
 * Phase 4 (CONTRACT §7.2.2, template 2026-11-A1): how a cancellation recorded by staff ends the contract.
 * ---------------------------------------------------------------------------------------------------------------- */

/** Panamá is UTC−5 all year (no DST): local midnight is 05:00 UTC. Never `Date` local-time methods. */
const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000;

/** The Panamá calendar date of an instant, "YYYY-MM-DD". */
export function isoDatePa(at: Date): string {
  return new Date(at.getTime() - PANAMA_OFFSET_MS).toISOString().slice(0, 10);
}

/** A real calendar date written "YYYY-MM-DD" (2027-02-30 is not one). */
export function isIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s;
}

/** 00:00 Panamá of the day after the Panamá date `date` ("YYYY-MM-DD"): the instant the service stops. */
export function dayAfterPa(date: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1) + PANAMA_OFFSET_MS);
}

/** Exit kinds staff can record; `garantia` is never asked for, it follows from the date of the cancellation. */
export type CancelExit = "no_renovacion" | "anticipada" | "salida_sla" | "incumplimiento_proveedor";
export type ContractExitKind = CancelExit | "garantia";

export interface CancellationInput {
  reason?: string | undefined;
  exit?: CancelExit | undefined;
  /** Last day of service (Panamá date, "YYYY-MM-DD"). */
  effectiveDate?: string | undefined;
  /** The actor is an admin (or the system): only admins record a breach by Vijor. */
  byAdmin: boolean;
  /**
   * A3 (owner 2026-11-21): false for a "productos" row — the first-month guarantee covers none of the product and
   * service lines, so the normal exits apply from day one (default true).
   */
  guarantee?: boolean | undefined;
}

export type CancellationError =
  | "fecha_no_aplica"
  | "fecha_requerida"
  | "fecha_invalida"
  | "fecha_pasada"
  | "fecha_posterior_vencimiento"
  | "solo_admin"
  | "motivo_requerido";

export type CancellationPlan =
  | { ok: true; exit: ContractExitKind; effectiveAt: Date; withinGuarantee: boolean; inputIgnored: boolean }
  | { ok: false; status: 400 | 403; code: CancellationError; message: string };

/** Spanish of Panamá, "tú" (CONTRACT §7.2.2; the texts the contract does not give are listed in the package report). */
export const CANCELLATION_MESSAGES: Readonly<Record<CancellationError, string>> = {
  fecha_no_aplica: "La no renovación termina al vencimiento; no lleva fecha.",
  fecha_requerida: "Indica la fecha de término.",
  fecha_invalida: "La fecha de término no es válida.",
  fecha_pasada: "La fecha de término no puede ser anterior al aviso.",
  fecha_posterior_vencimiento: "La fecha es posterior al vencimiento: usa «No renovar».",
  solo_admin: "Solo un administrador puede registrar un incumplimiento de Vijor.",
  motivo_requerido: "Indica el motivo del incumplimiento.",
};

const refuse = (status: 400 | 403, code: CancellationError): CancellationPlan => ({ ok: false, status, code, message: CANCELLATION_MESSAGES[code] });

/**
 * When and how a cancellation ends the contract (CONTRACT §7.2.2, F12). Pure; `now` is the instant of the notice.
 * - inside the 30-day guarantee → effective now, exit `garantia`, whatever the body says (`inputIgnored`);
 * - no exit and no date → `no_renovacion` at the end of the term (Phase-2 behaviour); no exit with a date → `anticipada`
 *   (the same reading billing applies to an absent exit);
 * - `no_renovacion` never takes a date;
 * - `anticipada`, `salida_sla` and `incumplimiento_proveedor` need the last day of service: the service stops at
 *   00:00 Panamá of the next day, the date is not before today's Panamá date and not past the end of the term;
 * - `incumplimiento_proveedor` is for admins only and needs a reason.
 */
export function cancellationPlan(c: { startAt: Date; endAt: Date }, input: CancellationInput, now: Date): CancellationPlan {
  if (input.guarantee !== false && withinGuarantee(c.startAt, now)) {
    return { ok: true, exit: "garantia", effectiveAt: now, withinGuarantee: true, inputIgnored: input.exit !== undefined || input.effectiveDate !== undefined };
  }
  const exit: CancelExit = input.exit ?? (input.effectiveDate === undefined ? "no_renovacion" : "anticipada");
  if (exit === "no_renovacion") {
    if (input.effectiveDate !== undefined) return refuse(400, "fecha_no_aplica");
    return { ok: true, exit, effectiveAt: c.endAt, withinGuarantee: false, inputIgnored: false };
  }
  if (exit === "incumplimiento_proveedor") {
    if (!input.byAdmin) return refuse(403, "solo_admin");
    if (!input.reason || input.reason.trim() === "") return refuse(400, "motivo_requerido");
  }
  if (input.effectiveDate === undefined) return refuse(400, "fecha_requerida");
  if (!isIsoDate(input.effectiveDate)) return refuse(400, "fecha_invalida");
  if (input.effectiveDate < isoDatePa(now)) return refuse(400, "fecha_pasada");
  const effectiveAt = dayAfterPa(input.effectiveDate);
  if (effectiveAt.getTime() > c.endAt.getTime()) return refuse(400, "fecha_posterior_vencimiento");
  return { ok: true, exit, effectiveAt, withinGuarantee: false, inputIgnored: false };
}

/* Phase 4 (P16, CONTRACT §7.2.4): the account status billing drives. */
export type AccountStatus = "activo" | "suspendido" | "cancelado";

/**
 * `facturacion.cuenta.suspendida` / `reactivada` → the new account status, or `null` when nothing changes:
 * `activo → suspendido` and `suspendido → activo` change; a `cancelado` account never changes; the same status is a no-op.
 */
export function billingStatusChange(current: string, target: "suspendido" | "activo"): AccountStatus | null {
  if (current === "activo" && target === "suspendido") return "suspendido";
  if (current === "suspendido" && target === "activo") return "activo";
  return null;
}
