import { itemLineCode, itemLineDescription } from "@vijor/events";

import { d, type Decimal, money, percentLabel } from "./money.js";
import { prorate, servedDays } from "./proration.js";
import { servicesAdvanceLines, servicesMonthlyTaxable } from "./services-billing.js";
import { TermsError, type BillingTerms } from "./terms.js";
import { daysInPeriod, periodLabel } from "./time.js";

/**
 * Recurring (advance) lines, the combo and the installation (CONTRACT P3–P5, P9, §5.4, §17 M1/M2).
 * Every amount comes from the contract snapshot (`BillingTerms`); the line texts are the exact Spanish of §5.4.
 * A2: a Conecta site may carry the link Vijor resells (concession ASEP No. 500): a `conecta`-source line with code
 * `enlace_reventa` at the signed price, never part of the combo. A customer's own link is never billed here.
 * A3 (ADR-0017): the "productos" component bills its monthly lines in advance (source `productos`, prorated, no combo);
 * its one-time lines go once on the subscription's first invoice, like the installation.
 */
export type LineSource = "plan" | "usuarios_contratados" | "usuarios_conteo" | "conecta" | "combo" | "instalacion" | "visita_extra" | "credito_sla" | "terminacion" | "productos" | "servicios";

export interface LineDraft {
  ref: string;
  code: string;
  description: string;
  qty: string;
  unitPrice: string;
  amount: string;
  source: LineSource;
  period?: string | undefined;
  componentId?: string | undefined;
  subscriptionId?: string | undefined;
  taxable: boolean;
}

export interface ComponentFacts {
  componentId: string;
  subscriptionId: string;
  kind: "soporte" | "internet" | "productos" | "servicios";
  startAt: Date;
  effectiveEndAt: Date | null;
  contractUsers: number;
  sites: readonly string[];
}

/** Support sources the combo applies to (never Conecta, add-ons, visits or the installation). */
export const SUPPORT_SOURCES: readonly LineSource[] = ["plan", "usuarios_contratados", "usuarios_conteo"];

const prorationNote = (served: number, days: number): string => (served < days ? ` (prorrateo: ${served} de ${days} días)` : "");

/** Contract users above the plan (billed in advance every month). */
export function contractedExtraUsers(t: BillingTerms, contractUsers: number): number {
  return t.support ? Math.max(0, contractUsers - t.support.maxUsers) : 0;
}

function extraUserPriceOf(t: BillingTerms): string {
  if (t.extraUserPrice === undefined) throw new TermsError("extra users need extraUserPrice in the snapshot");
  return t.extraUserPrice;
}

/**
 * One line; a full month keeps qty × unit = amount, a prorated line has qty 1 and unit = amount
 * (the description says the proration and the full unit price).
 */
function line(x: Omit<LineDraft, "qty" | "unitPrice" | "taxable"> & { qty: number; unit: string; partial: boolean }): LineDraft {
  const { qty, unit, partial, ...rest } = x;
  return { ...rest, qty: partial ? "1" : String(qty), unitPrice: partial ? rest.amount : money(d(unit)), taxable: true };
}

/** Advance lines of one component for one period, prorated by servedDays; [] when 0 days are served. */
export function advanceLines(c: ComponentFacts, t: BillingTerms, period: string): LineDraft[] {
  const served = servedDays(period, c.startAt, c.effectiveEndAt);
  if (served === 0) return [];
  const days = daysInPeriod(period);
  const partial = served < days;
  const note = prorationNote(served, days);
  const mes = periodLabel(period);
  const base = { period, componentId: c.componentId, subscriptionId: c.subscriptionId, partial };
  const out: LineDraft[] = [];

  if (c.kind === "soporte") {
    const s = t.support;
    if (!s) throw new TermsError("support component without a support plan in the snapshot");
    out.push(
      line({ ...base, ref: `plan:${c.componentId}:${period}`, code: s.code, description: `Plan ${s.name} (hasta ${s.maxUsers} usuarios) — ${mes}${note}`, qty: 1, unit: s.price, amount: prorate(s.price, served, days), source: "plan" }),
    );
    const extra = contractedExtraUsers(t, c.contractUsers);
    if (extra > 0) {
      const price = extraUserPriceOf(t);
      const full = money(d(price).mul(extra));
      out.push(
        line({
          ...base,
          ref: `usuarios:${c.componentId}:${period}`,
          code: "usuario_adicional",
          description: `Usuarios adicionales contratados (${extra} × $${price}) — ${mes}${note}`,
          qty: extra,
          unit: price,
          amount: prorate(full, served, days),
          source: "usuarios_contratados",
        }),
      );
    }
    return out;
  }

  if (c.kind === "servicios") {
    // A4 (Phase 9): the monthly block of the 2027 services contract
    if (!t.services) throw new TermsError("servicios component without services in the snapshot");
    return servicesAdvanceLines(c, t.services, period);
  }

  if (c.kind === "productos") {
    // A3: the monthly lines, in their signed order (the index keeps the ref stable)
    t.items.forEach((item, idx) => {
      if (item.billing !== "mensual") return;
      const full = money(d(item.unitPrice).mul(item.qty));
      out.push(
        line({
          ...base,
          ref: `producto:${c.componentId}:${period}:${idx}`,
          code: itemLineCode(item.kind),
          description: `${itemLineDescription(item)} — ${mes}${note}`.slice(0, 300),
          qty: item.qty,
          unit: item.unitPrice,
          amount: prorate(full, served, days),
          source: "productos",
        }),
      );
    });
    return out;
  }

  const i = t.internet;
  if (!i) throw new TermsError("internet component without an internet plan in the snapshot");
  c.sites.forEach((site, idx) => {
    out.push(
      line({ ...base, ref: `conecta:${c.componentId}:${period}:${idx}`, code: i.code, description: `${i.name} — ${site} — ${mes}${note}`, qty: 1, unit: i.pricePerSite, amount: prorate(i.pricePerSite, served, days), source: "conecta" }),
    );
    const link = (t.links ?? []).find((l) => l.site === site);
    if (link) {
      out.push(
        line({
          ...base,
          ref: `enlace:${c.componentId}:${period}:${idx}`,
          code: LINK_LINE_CODE,
          description: `Enlace de internet (reventa) — ${site} — ${link.speedMbps} Mbps, ${link.carrier} — ${mes}${note}`.slice(0, 300),
          qty: 1,
          unit: link.price,
          amount: prorate(link.price, served, days),
          source: "conecta",
        }),
      );
    }
  });
  return out;
}

/** A2: invoice line code of the resold link (catalogo add-on `enlace_reventa`). */
export const LINK_LINE_CODE = "enlace_reventa";

/** Σ monthly price of the resold links whose site is one of `sites` (the contract's Conecta sites). */
export function linksMonthly(t: BillingTerms, sites: readonly string[] | null = null): Decimal {
  return (t.links ?? []).filter((l) => sites === null || sites.includes(l.site)).reduce((acc, l) => acc.add(l.price), d(0));
}

/**
 * amount = money(S × (1 − percent/100)) − S, S = Σ support lines of one period (quote.ts rounding, §17 M2);
 * null when percent is null or S is 0. A ref starting with `combo_conteo:` gets the counted-users text.
 */
export function comboLine(supportLines: readonly LineDraft[], percent: string | null, ref: string, period: string): LineDraft | null {
  if (percent === null) return null;
  const s = supportLines.reduce((acc, l) => acc.add(l.amount), d(0));
  if (s.isZero()) return null;
  const amount = money(d(money(s.mul(d(1).sub(d(percent).div(100))))).sub(s));
  if (d(amount).isZero()) return null;
  const mes = periodLabel(period);
  const first = supportLines[0];
  const description = ref.startsWith("combo_conteo:") ? `Descuento combo sobre usuarios adicionales de ${mes}` : `Descuento combo con Conecta (${percentLabel(percent)} %) — ${mes}`;
  return {
    ref,
    code: "combo_internet",
    description,
    qty: "1",
    unitPrice: amount,
    amount,
    source: "combo",
    period,
    componentId: first?.componentId,
    subscriptionId: first?.subscriptionId,
    taxable: true,
  };
}

/** An internet component of the account is in force at `at` (start ≤ at < effective end). */
export function comboActiveAt(components: readonly Pick<ComponentFacts, "kind" | "startAt" | "effectiveEndAt">[], at: Date): boolean {
  const t = at.getTime();
  return components.some((c) => c.kind === "internet" && c.startAt.getTime() <= t && (c.effectiveEndAt === null || t < c.effectiveEndAt.getTime()));
}

/** Once per subscription: only when not waived and value > 0. */
export function installationLine(t: BillingTerms, subscriptionId: string): LineDraft | null {
  if (t.installationWaived || t.installationValue === undefined || !d(t.installationValue).gt(0)) return null;
  const amount = money(d(t.installationValue));
  return { ref: `instalacion:${subscriptionId}`, code: "instalacion", description: "Instalación", qty: "1", unitPrice: amount, amount, source: "instalacion", subscriptionId, taxable: true };
}

/** A3: the one-time product lines, once per subscription (with its first invoice, like the installation). */
export function oneTimeItemLines(t: BillingTerms, subscriptionId: string, componentId?: string): LineDraft[] {
  const out: LineDraft[] = [];
  t.items.forEach((item, idx) => {
    if (item.billing !== "unico") return;
    const amount = money(d(item.unitPrice).mul(item.qty));
    out.push({
      ref: `producto_unico:${subscriptionId}:${idx}`,
      code: itemLineCode(item.kind),
      description: itemLineDescription(item).slice(0, 300),
      qty: String(item.qty),
      unitPrice: money(d(item.unitPrice)),
      amount,
      source: "productos",
      subscriptionId,
      ...(componentId ? { componentId } : {}),
      taxable: true,
    });
  });
  return out;
}

/** A3: Σ of the monthly product lines of one full month (no combo). */
export function itemsMonthly(t: BillingTerms): Decimal {
  return t.items.filter((i) => i.billing === "mensual").reduce((acc, i) => acc.add(money(d(i.unitPrice).mul(i.qty))), d(0));
}

/** §17 M1/M2: taxable and total of one full month of every component the snapshot implies (all sites, contract users, combo when comboPercent). */
export function fullMonth(t: BillingTerms, contractUsers: number, sites: number): { taxable: string; total: string } {
  let support = d(0);
  if (t.support) {
    support = support.add(t.support.price);
    const extra = contractedExtraUsers(t, contractUsers);
    if (extra > 0) support = support.add(d(extraUserPriceOf(t)).mul(extra));
  }
  // A2: the resold links are part of the signed monthly total (no combo on them)
  const internet = t.internet ? d(t.internet.pricePerSite).mul(Math.max(0, sites)).add(linksMonthly(t)) : d(0);
  const supportNet = t.comboPercent !== null && !support.isZero() ? d(money(support.mul(d(1).sub(d(t.comboPercent).div(100))))) : support;
  // A3: the monthly product lines are part of the signed monthly total (no combo on them)
  // A4: the monthly block of a services contract (after its discount)
  const taxable = d(money(supportNet.add(internet).add(itemsMonthly(t)).add(servicesMonthlyTaxable(t.services))));
  const total = taxable.add(money(taxable.mul(t.itbmsRate)));
  return { taxable: money(taxable), total: money(total) };
}

/** §17 M1: |fullMonth.total − signedMonthlyTotal| ≤ 0.01. */
export function matchesSignedTotal(t: BillingTerms, contractUsers: number, sites: number, signedMonthlyTotal: string): boolean {
  return d(fullMonth(t, contractUsers, sites).total).sub(signedMonthlyTotal).abs().lte("0.01");
}
