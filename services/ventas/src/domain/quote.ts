import type { PriceTerms } from "@vijor/events";
import { Decimal } from "decimal.js";

/**
 * The quoter (brief §2 prices, §7 promises). Pure: every price comes in as a
 * snapshot from the catalogue read models; nothing here reads a clock or a table.
 * Money is a decimal string with 2 dp. Rounding: half-up to the cent, per line.
 */

export interface PlanSnapshot {
  code: string;
  name: string;
  type: "soporte" | "internet";
  price: string;
  maxUsers: number;
  visitsIncluded: number;
  itbmsRate: string; // "0.07"
}
export interface AddonSnapshot {
  code: string;
  name: string;
  price: string;
  /** A1: "unico" = one-time line (visita_adicional); everything else is monthly. */
  billing: "mensual" | "unico";
}
export interface PromoSnapshot {
  code: string;
  kind: "instalacion_gratis";
  available: boolean;
  fallbackPrice: string;
}
export interface DiscountRuleSnapshot {
  code: string;
  kind: "combo_internet" | "sla_credit";
  percent: string; // "10.00"
  active: boolean;
}

export interface QuoteRequest {
  supportPlan?: PlanSnapshot | undefined;
  users?: number | undefined;
  extraUserAddon?: AddonSnapshot | undefined;
  /** Conecta: one line per site. */
  internetPlan?: PlanSnapshot | undefined;
  internetSites?: string[] | undefined;
  /** A1: `note` is appended to the line ("Visita adicional en sitio — ticket TK-2026-0042, …"). */
  addons?: { addon: AddonSnapshot; qty: number; note?: string | undefined }[] | undefined;
  installationPromo?: PromoSnapshot | undefined;
  comboRule?: DiscountRuleSnapshot | undefined;
  /** A1: ITBMS rate of a quote without a plan (extra visit); a plan's rate always wins. */
  itbmsRate?: string | undefined;
}

export interface QuoteLine {
  code: string;
  description: string;
  qty: number;
  unitPrice: string;
  lineTotal: string;
  /** monthly recurring vs one-time (installation, extra visit) */
  recurring: boolean;
}

export interface QuoteTotals {
  lines: QuoteLine[];
  subtotal: string; // sum of lines (recurring + one-time) before discount
  discount: string; // combo discount on the support plan line(s)
  discountPercent: string;
  taxable: string;
  itbms: string;
  total: string; // first payment: monthly recurring + one-time, after discount, with tax
  monthlyRecurring: string; // what repeats every month, after discount, before tax
  monthlyTotal: string; // monthly recurring + tax
  oneTime: string; // installation, one-time add-ons, before tax
  promoApplied?: string | undefined;
}

const d = (s: string | number) => new Decimal(s);
const money = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export class QuoteError extends Error {}

export function buildQuote(req: QuoteRequest): QuoteTotals {
  const lines: QuoteLine[] = [];
  const hasAddon = (req.addons ?? []).some((a) => a.qty > 0);
  if (!req.supportPlan && !req.internetPlan && !hasAddon) throw new QuoteError("a quote needs a support plan, an internet plan or an add-on");

  let supportBase = d(0);
  if (req.supportPlan) {
    const users = req.users ?? req.supportPlan.maxUsers;
    if (users <= 0) throw new QuoteError("users must be positive");
    const plan = d(req.supportPlan.price);
    lines.push({ code: req.supportPlan.code, description: `Plan ${req.supportPlan.name} (hasta ${req.supportPlan.maxUsers} usuarios)`, qty: 1, unitPrice: money(plan), lineTotal: money(plan), recurring: true });
    supportBase = supportBase.add(plan);
    const extra = Math.max(0, users - req.supportPlan.maxUsers);
    if (extra > 0) {
      if (!req.extraUserAddon) throw new QuoteError("extra users need the usuario_adicional add-on price");
      const unit = d(req.extraUserAddon.price);
      const total = unit.mul(extra);
      lines.push({ code: req.extraUserAddon.code, description: `${req.extraUserAddon.name} (${extra} × ${money(unit)})`, qty: extra, unitPrice: money(unit), lineTotal: money(total), recurring: true });
      supportBase = supportBase.add(total);
    }
  }

  const hasInternet = !!req.internetPlan && (req.internetSites?.length ?? 0) > 0;
  if (req.internetPlan && !hasInternet) throw new QuoteError("internet needs at least one site");
  if (req.internetPlan && req.internetSites) {
    for (const site of req.internetSites) {
      const unit = d(req.internetPlan.price);
      lines.push({ code: req.internetPlan.code, description: `${req.internetPlan.name} — ${site}`, qty: 1, unitPrice: money(unit), lineTotal: money(unit), recurring: true });
    }
  }

  let oneTime = d(0);
  for (const { addon, qty, note } of req.addons ?? []) {
    if (qty <= 0) continue;
    const unit = d(addon.price);
    const recurring = addon.billing !== "unico";
    const lineTotal = unit.mul(qty);
    lines.push({ code: addon.code, description: note ? `${addon.name} — ${note}` : addon.name, qty, unitPrice: money(unit), lineTotal: money(lineTotal), recurring });
    if (!recurring) oneTime = oneTime.add(d(money(lineTotal)));
  }

  let promoApplied: string | undefined;
  if (req.installationPromo) {
    const free = req.installationPromo.available;
    const unit = free ? d(0) : d(req.installationPromo.fallbackPrice);
    lines.push({ code: "instalacion", description: free ? "Instalación (gratis: promoción primeros clientes)" : "Instalación", qty: 1, unitPrice: money(unit), lineTotal: money(unit), recurring: false });
    oneTime = oneTime.add(unit);
    if (free) promoApplied = req.installationPromo.code;
  }

  // Combo: −10 % on the support plan (plan + extra users) while an internet contract is active; never Conecta, never add-ons.
  let discount = d(0);
  let percent = d(0);
  if (req.supportPlan && hasInternet && req.comboRule?.active && req.comboRule.kind === "combo_internet") {
    percent = d(req.comboRule.percent);
    discount = supportBase.mul(percent).div(100);
  }

  const recurringGross = lines.filter((l) => l.recurring).reduce((acc, l) => acc.add(l.lineTotal), d(0));
  const subtotal = recurringGross.add(oneTime);
  const monthlyRecurring = recurringGross.sub(discount);
  const taxable = monthlyRecurring.add(oneTime);
  const rate = d(req.supportPlan?.itbmsRate ?? req.internetPlan?.itbmsRate ?? req.itbmsRate ?? "0.07");
  const itbms = taxable.mul(rate);
  const monthlyItbms = monthlyRecurring.mul(rate);

  return {
    lines,
    subtotal: money(subtotal),
    discount: money(discount),
    discountPercent: percent.toFixed(2),
    taxable: money(taxable),
    itbms: money(itbms),
    total: money(taxable.add(itbms)),
    monthlyRecurring: money(monthlyRecurring),
    monthlyTotal: money(monthlyRecurring.add(monthlyItbms)),
    oneTime: money(oneTime),
    promoApplied,
  };
}

/** Quotes are valid 15 days (brief: no figure given; the ERP can override per quote). */
export const QUOTE_VALID_DAYS = 15;

export interface PriceTermsExtras {
  pricedAt: Date;
  extraVisitAddon?: AddonSnapshot | undefined;
  slaCredit?: { percent: string; capPercent: string | null } | undefined;
}

/** D2: everything a signed contract must keep, taken from the snapshots the quote was priced with. */
export function priceTermsOf(req: QuoteRequest, x: PriceTermsExtras): PriceTerms {
  const comboApplied =
    !!req.supportPlan && !!req.internetPlan && (req.internetSites?.length ?? 0) > 0 && !!req.comboRule?.active && req.comboRule.kind === "combo_internet";
  return {
    pricedAt: x.pricedAt.toISOString(),
    currency: "USD",
    itbmsRate: req.supportPlan?.itbmsRate ?? req.internetPlan?.itbmsRate ?? req.itbmsRate ?? "0.07",
    ...(req.supportPlan
      ? { supportPlan: { code: req.supportPlan.code, name: req.supportPlan.name, price: money(d(req.supportPlan.price)), maxUsers: req.supportPlan.maxUsers, visitsIncluded: req.supportPlan.visitsIncluded } }
      : {}),
    ...(req.internetPlan ? { internetPlan: { code: req.internetPlan.code, name: req.internetPlan.name, pricePerSite: money(d(req.internetPlan.price)) } } : {}),
    ...(req.extraUserAddon ? { extraUserPrice: money(d(req.extraUserAddon.price)) } : {}),
    ...(x.extraVisitAddon?.billing === "unico" ? { extraVisitPrice: money(d(x.extraVisitAddon.price)) } : {}),
    ...(req.installationPromo ? { installationValue: money(d(req.installationPromo.fallbackPrice)), installationWaived: req.installationPromo.available } : {}),
    ...(comboApplied && req.comboRule ? { comboPercent: d(req.comboRule.percent).toFixed(2) } : {}),
    ...(x.slaCredit ? { slaCreditPercent: d(x.slaCredit.percent).toFixed(2), ...(x.slaCredit.capPercent ? { slaCreditCapPercent: d(x.slaCredit.capPercent).toFixed(2) } : {}) } : {}),
  };
}

/** A1 (D10): minutes the customer always gets to answer an extra-visit quote. */
export const EXTRA_VISIT_MIN_ANSWER_MIN = 60;

/**
 * A1 (D10): the extra visit is done only if accepted before this instant; the quote is valid until then.
 * scheduledAt − leadMin, but never earlier than now + EXTRA_VISIT_MIN_ANSWER_MIN and never later than scheduledAt.
 */
export function extraVisitAcceptBy(scheduledAt: Date, now: Date, leadMin: number): Date {
  const MIN = 60_000;
  const byLead = scheduledAt.getTime() - leadMin * MIN;
  const floor = Math.min(now.getTime() + EXTRA_VISIT_MIN_ANSWER_MIN * MIN, scheduledAt.getTime());
  return new Date(Math.max(byLead, floor));
}
