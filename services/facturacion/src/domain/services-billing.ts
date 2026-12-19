import type { ServicesTerms } from "@vijor/events";

import { d, money } from "./money.js";
import { prorate, servedDays } from "./proration.js";
import type { ComponentFacts, LineDraft } from "./recurring.js";
import { daysInPeriod, nextPeriod, periodLabel, periodOf } from "./time.js";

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
/** A5 (Phase 10): the template that follows the 2027 page (snapshot with `services.conditions`). */
export const SERVICES_TEMPLATE_A5 = "2027-01-A5";
/** A6 (Phase 14): A5 + Anexo C (servers); billed exactly like A5. */
export const SERVICES_TEMPLATE_A6 = "2027-01-A6";
/** Templates billed with the 2027 page's conditions (instalments, bonus, A5 cancellation). */
export function isA5Family(templateVersion: string | null | undefined): boolean {
  return templateVersion === SERVICES_TEMPLATE_A5 || templateVersion === SERVICES_TEMPLATE_A6;
}
export const SERVICES_INSTALLMENT_CODE = "instalacion_cuota";
export const SERVICES_BONO_CODE = "bono_primer_mes";

/** Instalments of the one-time block (1 = paid once). */
export const installmentsOf = (s: ServicesTerms): number => s.conditions?.nrcInstallments ?? 1;

/** Net (after its discount, pre-ITBMS) monthly block lines of one period: what the launch bonus gives back. */
const netOf = (lines: readonly LineDraft[]): string => money(lines.reduce((a, l) => a.add(d(l.amount)), d(0)));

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
  const bono = servicesBonoAmount(c, s, period, netOf(out));
  if (d(bono).gt(0)) {
    const amount = money(d(bono).neg());
    out.push({ ...base, ref: `servicio_bono:${c.componentId}:${period}`, code: SERVICES_BONO_CODE, description: `Bono de lanzamiento: primer mes gratis${tail}`.slice(0, 300), qty: "1", unitPrice: amount, amount });
  }
  return out;
}

/**
 * A5 launch bonus: one full month of the net monthly block, free. A month that starts mid-period is free in that
 * period and the rest of the month comes off the next one, so the customer always gets exactly one month.
 */
export function servicesBonoAmount(c: Pick<ComponentFacts, "startAt">, s: ServicesTerms, period: string, periodNet: string): string {
  if (!s.conditions?.firstMonthFree || !d(periodNet).gt(0)) return "0.00";
  const first = periodOf(c.startAt);
  if (period === first) return money(d(periodNet));
  if (period !== nextPeriod(first)) return "0.00";
  const days = daysInPeriod(first);
  const servedFirst = servedDays(first, c.startAt, null);
  if (servedFirst >= days) return "0.00";
  const usedInFirst = prorate(s.mrc.taxable, servedFirst, days);
  const rest = d(s.mrc.taxable).sub(usedInFirst);
  return money(rest.gt(d(periodNet)) ? d(periodNet) : rest.gt(0) ? rest : d(0));
}

/** A5: the one-time block in equal instalments (the last one takes the rounding), net of its discount. */
export function servicesInstallmentLines(s: ServicesTerms, subscriptionId: string, componentId?: string): LineDraft[] {
  const n = installmentsOf(s);
  if (n <= 1) return [];
  const total = d(s.nrc.taxable);
  const each = d(money(total.div(n)));
  const base = { subscriptionId, source: "servicios" as const, taxable: true, ...(componentId ? { componentId } : {}) };
  return Array.from({ length: n }, (_, i) => {
    const amount = money(i === n - 1 ? total.sub(each.mul(n - 1)) : each);
    return { ...base, ref: `servicio_cuota:${subscriptionId}:${i + 1}`, code: SERVICES_INSTALLMENT_CODE, description: `Instalación y equipos — cuota ${i + 1} de ${n} (sin recargo)`, qty: "1", unitPrice: amount, amount };
  });
}

/** The one-time block, once per subscription (with its first invoice). */
export function servicesOneTimeLines(s: ServicesTerms, subscriptionId: string, componentId?: string): LineDraft[] {
  if (installmentsOf(s) > 1) return []; // A5: billed by `servicesInstallmentLines`, one per monthly invoice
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
  if ((x.templateVersion !== SERVICES_TEMPLATE && !isA5Family(x.templateVersion)) || x.renewedCount > 0) return false;
  if (x.effectiveAt.getTime() >= x.initialEndAt.getTime()) return false;
  return x.exit === "anticipada" || (x.exit === "salida_sla" && !x.slaExitEligible);
}

/**
 * A5 early cancellation (the 2027 page): the monthly block that is missing to complete the term (prorated by Panamá
 * days from the end of service), the one-time instalments not billed yet (same refs, so never twice) and, with the
 * launch bonus, the month given away. Pre-ITBMS; no fixed fee.
 */
export function servicesA5CancellationLines(s: ServicesTerms, x: { subscriptionId: string; componentId: string; effectiveAt: Date; initialEndAt: Date; billedRefs: ReadonlySet<string> }): LineDraft[] {
  const base = { source: "terminacion" as const, subscriptionId: x.subscriptionId, componentId: x.componentId, taxable: true };
  const out: LineDraft[] = [];
  let rest = d(0);
  if (x.effectiveAt.getTime() < x.initialEndAt.getTime()) {
    for (let p = periodOf(x.effectiveAt); ; p = nextPeriod(p)) {
      const served = servedDays(p, x.effectiveAt, x.initialEndAt);
      rest = rest.add(prorate(s.mrc.taxable, served, daysInPeriod(p)));
      if (p === periodOf(new Date(x.initialEndAt.getTime() - 1))) break;
    }
  }
  if (rest.gt(0)) {
    const amount = money(rest);
    out.push({ ...base, ref: `cancelacion:${x.componentId}`, code: SERVICES_EARLY_CANCELLATION_CODE, description: `Mensualidades que faltan para completar el contrato de ${s.termMonths} meses`, qty: "1", unitPrice: amount, amount });
  }
  for (const l of servicesInstallmentLines(s, x.subscriptionId, x.componentId)) {
    if (!x.billedRefs.has(l.ref)) out.push({ ...l, source: "terminacion" as const, description: `${l.description} — pendiente por cancelación anticipada` });
  }
  if (s.conditions?.firstMonthFree && d(s.mrc.taxable).gt(0)) {
    const amount = money(d(s.mrc.taxable));
    out.push({ ...base, ref: `cancelacion_bono:${x.componentId}`, code: SERVICES_EARLY_CANCELLATION_CODE, description: "Mes regalado con el bono de lanzamiento (cancelación anticipada)", qty: "1", unitPrice: amount, amount });
  }
  return out;
}
