import { type ItemBilling, type ItemKind, type PriceTerms, ITEM_DESCRIPTION_MAX, ITEM_KINDS, MAX_ITEMS, itemLineCode, itemLineDescription } from "@vijor/events";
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
  /** Sales chose «Sin ITBMS»: rate 0 for the quote, its contract and its invoices. */
  withoutItbms?: boolean | undefined;
  /**
   * A2 (concession ASEP No. 500): at most one resold internet link per Conecta site, priced by sales (no list price).
   * A site without a link uses the customer's own link. The combo never applies to these lines.
   */
  internetLinks?: InternetLinkRequest[] | undefined;
  /** The catalogue's `enlace_reventa` add-on (code and name of the line); required when there are links. */
  linkAddon?: Pick<AddonSnapshot, "code" | "name"> | undefined;
  /**
   * A3 (ADR-0017): "Otros productos y servicios" — goods, licences and one-off work, priced by sales per line (pre-ITBMS,
   * no list price). `unico` = once with the first invoice; `mensual` = every month. Never part of the combo.
   */
  items?: ItemRequest[] | undefined;
}

export interface ItemRequest {
  kind: ItemKind;
  description: string;
  qty: number;
  /** pre-ITBMS unit price, decimal string */
  unitPrice: string;
  billing: ItemBilling;
}

/** A3: validates the lines (Throws QuoteError). Prices are typed by sales: a positive amount, at most 2 decimals. */
function checkItems(items: readonly ItemRequest[]): void {
  if (items.length > MAX_ITEMS) throw new QuoteError(`at most ${MAX_ITEMS} product and service lines`);
  for (const i of items) {
    if (!(ITEM_KINDS as readonly string[]).includes(i.kind)) throw new QuoteError(`unknown product kind: ${i.kind}`);
    const text = i.description.trim();
    if (text.length === 0 || text.length > ITEM_DESCRIPTION_MAX) throw new QuoteError("every product line needs a description");
    if (!Number.isInteger(i.qty) || i.qty <= 0 || i.qty > 10_000) throw new QuoteError("the product line quantity must be a whole number above 0");
    if (!/^\d+(\.\d{1,2})?$/.test(i.unitPrice) || !d(i.unitPrice).gt(0)) throw new QuoteError("the product line needs a unit price above 0");
    if (i.billing !== "unico" && i.billing !== "mensual") throw new QuoteError("the product line is billed once or monthly");
  }
}

export interface InternetLinkRequest {
  site: string;
  /** pre-ITBMS monthly price, decimal string */
  monthlyPrice: string;
  speedMbps: number;
  carrier: string;
}

/** A2: catalogo's add-on of the resold link (pricing `cotizado`). */
export const LINK_ADDON_CODE = "enlace_reventa";

/** "Enlace de internet (reventa) — Sede principal — 200 Mbps, Proveedor X" */
export function linkLineDescription(name: string, l: Pick<InternetLinkRequest, "site" | "speedMbps" | "carrier">): string {
  return `${name} — ${l.site} — ${l.speedMbps} Mbps, ${l.carrier}`;
}

/** Validates the links against the Conecta sites; returns them keyed by site. Throws QuoteError. */
function linksBySite(req: QuoteRequest): Map<string, InternetLinkRequest> {
  const out = new Map<string, InternetLinkRequest>();
  const links = req.internetLinks ?? [];
  if (links.length === 0) return out;
  if (!req.internetPlan || (req.internetSites?.length ?? 0) === 0) throw new QuoteError("a resold link needs a Conecta site");
  if (!req.linkAddon) throw new QuoteError("a resold link needs the enlace_reventa add-on in the catalogue");
  const sites = new Set(req.internetSites);
  for (const l of links) {
    if (!sites.has(l.site)) throw new QuoteError(`the resold link's site is not a Conecta site: ${l.site}`);
    if (out.has(l.site)) throw new QuoteError(`only one resold link per site: ${l.site}`);
    if (!/^\d+(\.\d{1,2})?$/.test(l.monthlyPrice) || !d(l.monthlyPrice).gt(0)) throw new QuoteError("the resold link needs a monthly price above 0");
    if (!Number.isInteger(l.speedMbps) || l.speedMbps <= 0) throw new QuoteError("the resold link needs a speed in Mbps");
    if (l.carrier.trim().length === 0) throw new QuoteError("the resold link needs the carrier");
    out.set(l.site, l);
  }
  return out;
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
  const items = req.items ?? [];
  if (!req.supportPlan && !req.internetPlan && !hasAddon && items.length === 0) throw new QuoteError("a quote needs a support plan, an internet plan, an add-on or a product line");
  checkItems(items);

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
  const links = linksBySite(req);
  if (req.internetPlan && req.internetSites) {
    for (const site of req.internetSites) {
      const unit = d(req.internetPlan.price);
      lines.push({ code: req.internetPlan.code, description: `${req.internetPlan.name} — ${site}`, qty: 1, unitPrice: money(unit), lineTotal: money(unit), recurring: true });
      // A2: the resold link of the site, right below its Conecta line; monthly, no combo
      const link = links.get(site);
      if (link && req.linkAddon) {
        const price = money(d(link.monthlyPrice));
        lines.push({ code: req.linkAddon.code, description: linkLineDescription(req.linkAddon.name, link), qty: 1, unitPrice: price, lineTotal: price, recurring: true });
      }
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

  // A3: other products and services, after the services and their add-ons; never in the combo (supportBase)
  for (const i of items) {
    const unit = d(i.unitPrice);
    const lineTotal = money(unit.mul(i.qty));
    const recurring = i.billing === "mensual";
    lines.push({ code: itemLineCode(i.kind), description: itemLineDescription(i), qty: i.qty, unitPrice: money(unit), lineTotal, recurring });
    if (!recurring) oneTime = oneTime.add(d(lineTotal));
  }

  let promoApplied: string | undefined;
  if (req.installationPromo) {
    const free = req.installationPromo.available;
    const unit = free ? d(0) : d(req.installationPromo.fallbackPrice);
    lines.push({ code: "instalacion", description: free ? "Instalación (gratis: promoción primeros clientes)" : "Instalación", qty: 1, unitPrice: money(unit), lineTotal: money(unit), recurring: false });
    oneTime = oneTime.add(unit);
    if (free) promoApplied = req.installationPromo.code;
  }

  // Combo: −10 % on the support plan (plan + extra users) while an internet contract is active; never Conecta, never
  // add-ons, never the resold link (A2: supportBase only ever holds the support lines).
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
  const rate = d(rateOf(req));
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

/** The ITBMS rate of a quote: 0 when sales chose «Sin ITBMS», else the plan's, else the catalogue's. */
export function rateOf(req: Pick<QuoteRequest, "supportPlan" | "internetPlan" | "itbmsRate" | "withoutItbms">): string {
  if (req.withoutItbms) return "0.00";
  return req.supportPlan?.itbmsRate ?? req.internetPlan?.itbmsRate ?? req.itbmsRate ?? "0.07";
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
    itbmsRate: rateOf(req),
    ...(req.supportPlan
      ? { supportPlan: { code: req.supportPlan.code, name: req.supportPlan.name, price: money(d(req.supportPlan.price)), maxUsers: req.supportPlan.maxUsers, visitsIncluded: req.supportPlan.visitsIncluded } }
      : {}),
    ...(req.internetPlan ? { internetPlan: { code: req.internetPlan.code, name: req.internetPlan.name, pricePerSite: money(d(req.internetPlan.price)) } } : {}),
    ...(req.extraUserAddon ? { extraUserPrice: money(d(req.extraUserAddon.price)) } : {}),
    ...(x.extraVisitAddon?.billing === "unico" ? { extraVisitPrice: money(d(x.extraVisitAddon.price)) } : {}),
    ...(req.installationPromo ? { installationValue: money(d(req.installationPromo.fallbackPrice)), installationWaived: req.installationPromo.available } : {}),
    ...(comboApplied && req.comboRule ? { comboPercent: d(req.comboRule.percent).toFixed(2) } : {}),
    ...(x.slaCredit ? { slaCreditPercent: d(x.slaCredit.percent).toFixed(2), ...(x.slaCredit.capPercent ? { slaCreditCapPercent: d(x.slaCredit.capPercent).toFixed(2) } : {}) } : {}),
    ...(req.internetPlan && (req.internetLinks?.length ?? 0) > 0
      ? {
          internetLinks: (req.internetLinks ?? []).map((l) => ({ site: l.site, monthlyPrice: money(d(l.monthlyPrice)), speedMbps: l.speedMbps, carrier: l.carrier.trim() })),
        }
      : {}),
    ...((req.items?.length ?? 0) > 0
      ? { items: (req.items ?? []).map((i) => ({ kind: i.kind, description: i.description.trim(), qty: i.qty, unitPrice: money(d(i.unitPrice)), billing: i.billing })) }
      : {}),
  };
}

/** A3: one half of the totals (one-time or monthly): before ITBMS, ITBMS, with ITBMS. */
export interface SplitPart {
  subtotal: string;
  itbms: string;
  total: string;
}
export interface QuoteSplit {
  /** installation, one-time add-ons and one-time product lines (paid with the first invoice) */
  oneTime: SplitPart;
  /** what repeats every month, after the combo discount */
  monthly: SplitPart;
}

/**
 * A3 (ADR-0017): the one-time and the monthly subtotals apart, each with its ITBMS — for the preview, the PDFs and the
 * public pages. Computed only from the stored values (lines, discount, total, monthlyTotal), so a quote or contract
 * stored before A3 splits the same way: monthly total = `monthlyTotal`, one-time total = `total − monthlyTotal`.
 */
export function quoteSplit(q: { lines: readonly Pick<QuoteLine, "lineTotal" | "recurring">[]; discount: string; total: string; monthlyTotal: string }): QuoteSplit {
  const recurring = q.lines.filter((l) => l.recurring).reduce((acc, l) => acc.add(l.lineTotal), d(0));
  const once = q.lines.filter((l) => !l.recurring).reduce((acc, l) => acc.add(l.lineTotal), d(0));
  const monthlySub = recurring.sub(q.discount);
  const monthlyTotal = d(q.monthlyTotal);
  const oneTimeTotal = d(q.total).sub(monthlyTotal);
  return {
    oneTime: { subtotal: money(once), itbms: money(oneTimeTotal.sub(once)), total: money(oneTimeTotal) },
    monthly: { subtotal: money(monthlySub), itbms: money(monthlyTotal.sub(monthlySub)), total: money(monthlyTotal) },
  };
}

/** A3: the product lines of a snapshot, split by billing (absent = none). */
export function itemsOf(t: Pick<PriceTerms, "items"> | null | undefined): { all: NonNullable<PriceTerms["items"]>; oneTime: NonNullable<PriceTerms["items"]>; monthly: NonNullable<PriceTerms["items"]> } {
  const all = t?.items ?? [];
  return { all, oneTime: all.filter((i) => i.billing === "unico"), monthly: all.filter((i) => i.billing === "mensual") };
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
