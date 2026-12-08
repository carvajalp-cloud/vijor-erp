import type { ItemBilling, ItemKind, PriceTerms, ServicesTerms } from "@vijor/events";

import { d, money } from "./money.js";

/**
 * Billing terms (CONTRACT P2, §5.4): normalized from the signed contract's `priceTerms` snapshot only.
 * There is no catalogue fallback for anything (§17 M3): billing never reads today's prices.
 */
export interface BillingTerms {
  currency: "USD";
  itbmsRate: string;
  support?: { code: string; name: string; price: string; maxUsers: number; visitsIncluded: number } | undefined;
  internet?: { code: string; name: string; pricePerSite: string } | undefined;
  /** A2: links resold by Vijor (concession ASEP No. 500), one per Conecta site, at the signed price; [] = own links only. */
  links?: { site: string; price: string; speedMbps: number; carrier: string }[] | undefined;
  /** A3: "Otros productos y servicios" at the signed price (pre-ITBMS); [] = none. Never in the combo or the guarantee. */
  items: { kind: ItemKind; description: string; qty: number; unitPrice: string; billing: ItemBilling }[];
  /** A4 (Phase 9): the 2027 services contract (NRC and MRC blocks), as signed. */
  services?: ServicesTerms | undefined;
  extraUserPrice?: string | undefined;
  extraVisitPrice?: string | undefined;
  installationValue?: string | undefined;
  installationWaived: boolean;
  comboPercent: string | null;
  slaCreditPercent: string | null;
  slaCreditCapPercent: string | null;
}

export class TermsError extends Error {}

const pct = (x: string | undefined): string | null => (x === undefined ? null : d(x).toFixed(2));
const amt = (x: string | undefined): string | undefined => (x === undefined ? undefined : money(d(x)));

/** comboPercent = pt.comboPercent ?? null (no catalogue fallback, §17 M3). Throws TermsError on a non-USD currency. */
export function termsOf(pt: PriceTerms): BillingTerms {
  if ((pt.currency as string) !== "USD") throw new TermsError(`unsupported currency ${String(pt.currency)}`);
  const sp = pt.supportPlan;
  const ip = pt.internetPlan;
  return {
    currency: "USD",
    itbmsRate: pt.itbmsRate,
    support: sp ? { code: sp.code, name: sp.name, price: money(d(sp.price)), maxUsers: sp.maxUsers, visitsIncluded: sp.visitsIncluded } : undefined,
    internet: ip ? { code: ip.code, name: ip.name, pricePerSite: money(d(ip.pricePerSite)) } : undefined,
    links: ip ? (pt.internetLinks ?? []).map((l) => ({ site: l.site, price: money(d(l.monthlyPrice)), speedMbps: l.speedMbps, carrier: l.carrier })) : [],
    items: (pt.items ?? []).map((i) => ({ kind: i.kind, description: i.description, qty: i.qty, unitPrice: money(d(i.unitPrice)), billing: i.billing })),
    services: pt.services,
    extraUserPrice: amt(pt.extraUserPrice),
    extraVisitPrice: amt(pt.extraVisitPrice),
    installationValue: amt(pt.installationValue),
    installationWaived: pt.installationWaived ?? false,
    comboPercent: pct(pt.comboPercent),
    slaCreditPercent: pct(pt.slaCreditPercent),
    slaCreditCapPercent: pct(pt.slaCreditCapPercent),
  };
}
