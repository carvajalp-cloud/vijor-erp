import type { ServicesTerms } from "@vijor/events";

import { d, money } from "./money.js";
import { prorate, servedDays } from "./proration.js";
import type { ComponentFacts, LineDraft } from "./recurring.js";
import { daysInPeriod, periodLabel } from "./time.js";

/**
 * A4 (Phase 9, ADR-0018): billing of a 2027 services contract, from its signed snapshot only (`priceTerms.services`).
 * NRC and MRC never mix: the one-time block (installation, equipment, its discount) goes once with the subscription's
 * first invoice; the monthly block (services, Internet Vijor, its discount) every month in advance, prorated. The line
 * texts are the snapshot's own (never the carrier). Source `servicios`; no combo, no SLA credit.
 */
export const SERVICES_DISCOUNT_CODE = "descuento_servicios";
export const SERVICES_EARLY_CANCELLATION_CODE = "cancelacion_anticipada";
/** Template of the 2027 services contract (ventas `SERVICES_TEMPLATE_VERSION`). */
export const SERVICES_TEMPLATE = "2027-01-A4";

const partialNote = (served: number, days: number): string => (served < days ? ` (prorrateo: ${served} de ${days} días)` : "");

/** The monthly lines of one period of the `servicios` component; [] when no day is served. */
export function servicesAdvanceLines(c: ComponentFacts, s: ServicesTerms, period: string): LineDraft[] {
  const served = servedDays(period, c.startAt, c.effectiveEndAt);
  if (served === 0) return [];
  const days = daysInPeriod(period);
  const partial = served < days;
  const tail = ` — ${periodLabel(period)}${partialNote(served, days)}`;
  const base = { period, componentId: c.componentId, subscriptionId: c.subscriptionId, source: "servicios" as const, taxable: true };
  const out: LineDraft[] = [];
  s.lines.forEach((l, idx) => {
    if (l.chargeType !== "mrc") return;
    const amount = prorate(l.lineTotal, served, days);
    out.push({ ...base, ref: `servicio:${c.componentId}:${period}:${idx}`, code: l.code, description: `${l.description}${tail}`.slice(0, 300), qty: partial ? "1" : String(l.qty), unitPrice: partial ? amount : money(d(l.unitPrice)), amount });
  });
  if (d(s.mrc.discount).gt(0)) {
    const amount = money(d(prorate(s.mrc.discount, served, days)).neg());
    out.push({ ...base, ref: `servicio_descuento:${c.componentId}:${period}`, code: SERVICES_DISCOUNT_CODE, description: `Descuento del pago mensual${tail}`.slice(0, 300), qty: "1", unitPrice: amount, amount });
  }
  return out;
}

/** The one-time block, once per subscription (with its first invoice). */
export function servicesOneTimeLines(s: ServicesTerms, subscriptionId: string, componentId?: string): LineDraft[] {
  const base = { subscriptionId, source: "servicios" as const, taxable: true, ...(componentId ? { componentId } : {}) };
  const out: LineDraft[] = [];
  s.lines.forEach((l, idx) => {
    if (l.chargeType !== "nrc") return;
    out.push({ ...base, ref: `servicio_unico:${subscriptionId}:${idx}`, code: l.code, description: `${l.description} (pago único)`.slice(0, 300), qty: String(l.qty), unitPrice: money(d(l.unitPrice)), amount: money(d(l.lineTotal)) });
  });
  if (d(s.nrc.discount).gt(0)) {
    const amount = money(d(s.nrc.discount).neg());
    out.push({ ...base, ref: `servicio_unico_descuento:${subscriptionId}`, code: SERVICES_DISCOUNT_CODE, description: "Descuento del pago único", qty: "1", unitPrice: amount, amount });
  }
  return out;
}

/** The positive lines a services discount line reduces (same block; for the PAC's per-item ITBMS). */
export function servicesDiscountTargets(discount: Pick<LineDraft, "ref" | "componentId" | "period">, line: Pick<LineDraft, "ref" | "componentId" | "period" | "source">): boolean {
  if (line.source !== "servicios") return false;
  if (discount.ref.startsWith("servicio_unico_descuento:")) return line.ref.startsWith(`servicio_unico:${discount.ref.slice("servicio_unico_descuento:".length)}:`);
  return line.ref.startsWith("servicio:") && line.componentId === discount.componentId && line.period === discount.period;
}

/** Taxable of one full month (the MRC block after its discount): part of the §17 M1 check. */
export function servicesMonthlyTaxable(s: ServicesTerms | undefined): string {
  return s ? money(d(s.mrc.taxable)) : "0.00";
}

/** Fixed early-cancellation charge of the A4 template (owner 2026-12-08: US$150 + ITBMS; the gateway is returned). */
export function servicesEarlyCancellationLine(s: ServicesTerms, subscriptionId: string, componentId: string): LineDraft | null {
  const fee = d(s.earlyCancellationFee);
  if (!fee.gt(0)) return null;
  const amount = money(fee);
  return { ref: `cancelacion:${componentId}`, code: SERVICES_EARLY_CANCELLATION_CODE, description: `Cargo por cancelación anticipada (contrato de ${s.termMonths} meses)`, qty: "1", unitPrice: amount, amount, source: "terminacion", subscriptionId, componentId, taxable: true };
}

/**
 * Whether the fixed A4 charge applies when the services contract closes: an early exit (`anticipada`, or a
 * non-eligible SLA exit) inside the initial term, never in the guarantee, at the end of term, on a provider breach or
 * in a renewed period.
 */
export function servicesCancellationApplies(x: { templateVersion: string | null; exit: string; renewedCount: number; effectiveAt: Date; initialEndAt: Date; slaExitEligible: boolean }): boolean {
  if (x.templateVersion !== SERVICES_TEMPLATE || x.renewedCount > 0) return false;
  if (x.effectiveAt.getTime() >= x.initialEndAt.getTime()) return false;
  return x.exit === "anticipada" || (x.exit === "salida_sla" && !x.slaExitEligible);
}
