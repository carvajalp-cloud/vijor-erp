/**
 * Phase 9 (A4, ADR-0018) — salesperson commission on a signed services contract. Pure.
 *
 * - Monthly part: one month of the new MRC after its discount, pre-ITBMS, counting Internet Vijor only by its margin
 *   (price − carrier cost), never the carrier's cost.
 * - One-time part: 10 % of the gross margin collected on installation and equipment (NRC after discount − NRC cost),
 *   never negative.
 * - A salesperson marked `commission_eligible = false` (the partner) earns nothing.
 * - Held (`por_pagar`) until the account has 3 paid invoices issued after the signature, then `liberada`; an admin
 *   marks it `pagada`. A cancelled contract before release voids it (`anulada`).
 */
import { Decimal } from "decimal.js";

export const COMMISSION_NRC_PERCENT = "10";
export const COMMISSION_PAID_INVOICES = 3;
export const COMMISSION_STATUSES = ["por_pagar", "liberada", "pagada", "anulada"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

export interface CommissionInput {
  eligible: boolean;
  /** MRC after discount, pre-ITBMS */
  mrcTaxable: string;
  /** monthly carrier cost of the Internet Vijor links */
  internetCost: string;
  /** NRC after discount, pre-ITBMS */
  nrcTaxable: string;
  /** internal cost of installation (gateway + installer) and equipment */
  nrcCost: string;
}

export interface Commission {
  mrcPart: string;
  nrcPart: string;
  total: string;
}

const d = (x: string | number) => new Decimal(x);
const fix = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export function commissionOf(x: CommissionInput): Commission {
  if (!x.eligible) return { mrcPart: "0.00", nrcPart: "0.00", total: "0.00" };
  const mrcPart = Decimal.max(0, d(x.mrcTaxable).sub(x.internetCost));
  const nrcMargin = Decimal.max(0, d(x.nrcTaxable).sub(x.nrcCost));
  const nrcPart = nrcMargin.mul(COMMISSION_NRC_PERCENT).div(100);
  return { mrcPart: fix(mrcPart), nrcPart: fix(nrcPart), total: fix(d(fix(mrcPart)).add(fix(nrcPart))) };
}

/** Status after counting the account's paid invoices (issued after the signature). Never moves a paid or void row. */
export function commissionStatusAfter(current: CommissionStatus, paidInvoices: number): CommissionStatus {
  if (current !== "por_pagar") return current;
  return paidInvoices >= COMMISSION_PAID_INVOICES ? "liberada" : "por_pagar";
}

export class CommissionError extends Error {
  constructor(public readonly code: "transicion_invalida", message: string) {
    super(message);
  }
}

/** Admin actions: pay a released commission; void one not yet paid (contract cancelled). */
export function commissionAction(current: CommissionStatus, action: "pagar" | "anular"): CommissionStatus {
  if (action === "pagar" && current === "liberada") return "pagada";
  if (action === "anular" && (current === "por_pagar" || current === "liberada")) return "anulada";
  throw new CommissionError("transicion_invalida", `No se puede ${action} una comisión en estado «${current.replace(/_/g, " ")}».`);
}
