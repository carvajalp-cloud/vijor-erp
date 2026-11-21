import { d, Decimal, money } from "./money.js";
import { prorate, servedDays } from "./proration.js";
import type { LineDraft } from "./recurring.js";
import { addMonths, daysInPeriod } from "./time.js";

/**
 * Early termination per contract template 2026-11-A1 (CONTRACT P11, §5.8): never a fixed sum, never for a provider
 * breach, never in a renewed period; unserved prepaid days are credited.
 */

/** max m with addMonths(from, m) ≤ to; 0 when to ≤ from. */
export function fullMonthsBetween(from: Date, to: Date): number {
  if (to.getTime() <= from.getTime()) return 0;
  let m = 0;
  while (addMonths(from, m + 1).getTime() <= to.getTime()) m += 1;
  return m;
}

export type ContractExit = "garantia" | "no_renovacion" | "anticipada" | "salida_sla" | "incumplimiento_proveedor";

/** Contract templates whose text has the «Terminación anticipada» clause. */
export const TEMPLATES_WITH_TERMINATION_CLAUSE: readonly string[] = ["2026-11-A1", "2026-11-A2", "2026-11-A3"];

export type TerminationReason = "cobrado" | "garantia" | "vencimiento" | "renovado" | "instalacion_cobrada" | "salida_sla" | "incumplimiento_proveedor" | "parcial" | "plantilla";

/**
 * charge = installationValue × full months left ÷ termMonths, only when the installation was waived, the exit is
 * `anticipada` (or a `salida_sla` that is not eligible), the contract is in its initial term, the template has the
 * clause and this is the last component of the subscription.
 */
export function terminationCharge(x: {
  exit: ContractExit;
  templateVersion: string | null;
  renewedCount: number;
  installationWaived: boolean;
  installationValue: string | null;
  termMonths: number;
  initialEndAt: Date;
  effectiveAt: Date;
  lastComponent: boolean;
  slaExitEligible: boolean;
}): { amount: string; monthsLeft: number; reason: TerminationReason } {
  if (!Number.isInteger(x.termMonths) || x.termMonths <= 0) throw new RangeError(`invalid term ${x.termMonths}`);
  const monthsLeft = fullMonthsBetween(x.effectiveAt, x.initialEndAt);
  const none = (reason: TerminationReason) => ({ amount: "0.00", monthsLeft, reason });
  if (x.exit === "garantia") return none("garantia");
  if (x.exit === "no_renovacion") return none("vencimiento");
  if (x.exit === "incumplimiento_proveedor") return none("incumplimiento_proveedor");
  if (x.templateVersion === null || !TEMPLATES_WITH_TERMINATION_CLAUSE.includes(x.templateVersion)) return none("plantilla");
  if (!x.lastComponent) return none("parcial");
  if (x.renewedCount > 0) return none("renovado");
  if (!x.installationWaived) return none("instalacion_cobrada");
  if (monthsLeft === 0) return none("vencimiento");
  if (x.exit === "salida_sla" && x.slaExitEligible) return none("salida_sla");
  const value = d(x.installationValue ?? "0");
  return { amount: money(value.mul(monthsLeft).div(x.termMonths)), monthsLeft, reason: "cobrado" };
}

/** The closing charge line (ref `terminacion:{subscriptionId}`). */
export function terminationLine(x: { subscriptionId: string; installationValue: string; termMonths: number; monthsLeft: number; amount: string }): LineDraft {
  const amount = money(d(x.amount));
  return {
    ref: `terminacion:${x.subscriptionId}`,
    code: "terminacion_anticipada",
    description: `Cargo por terminación anticipada: instalación de $${money(d(x.installationValue))} ÷ ${x.termMonths} × ${x.monthsLeft} meses`,
    qty: "1",
    unitPrice: amount,
    amount,
    source: "terminacion",
    subscriptionId: x.subscriptionId,
    taxable: true,
  };
}

/** Amount of `billed` that should not have been billed given the new end (as a positive credit string, ≥ 0). */
export function unservedCredit(billedAmount: string, fullAmount: string, period: string, startAt: Date, effectiveEndAt: Date): string {
  const due = prorate(fullAmount, servedDays(period, startAt, effectiveEndAt), daysInPeriod(period));
  return money(Decimal.max(0, d(billedAmount).sub(due)));
}
