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
  addons?: { addon: AddonSnapshot; qty: number }[] | undefined;
  installationPromo?: PromoSnapshot | undefined;
  comboRule?: DiscountRuleSnapshot | undefined;
}

export interface QuoteLine {
  code: string;
  description: string;
  qty: number;
  unitPrice: string;
  lineTotal: string;
  /** monthly recurring vs one-time (installation) */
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
  oneTime: string; // installation etc., before tax
  promoApplied?: string | undefined;
}

const d = (s: string | number) => new Decimal(s);
const money = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export class QuoteError extends Error {}

export function buildQuote(req: QuoteRequest): QuoteTotals {
  const lines: QuoteLine[] = [];
  if (!req.supportPlan && !req.internetPlan) throw new QuoteError("a quote needs a support plan or an internet plan");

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
      lines.push({ code: req.internetPlan.code, description: `${req.internetPlan.name} — sede ${site} (enlace cotizado aparte)`, qty: 1, unitPrice: money(unit), lineTotal: money(unit), recurring: true });
    }
  }

  for (const { addon, qty } of req.addons ?? []) {
    if (qty <= 0) continue;
    const unit = d(addon.price);
    lines.push({ code: addon.code, description: addon.name, qty, unitPrice: money(unit), lineTotal: money(unit.mul(qty)), recurring: true });
  }

  let oneTime = d(0);
  let promoApplied: string | undefined;
  if (req.installationPromo) {
    const free = req.installationPromo.available;
    const unit = free ? d(0) : d(req.installationPromo.fallbackPrice);
    lines.push({ code: "instalacion", description: free ? "Instalación (gratis: promoción primeros clientes)" : "Instalación", qty: 1, unitPrice: money(unit), lineTotal: money(unit), recurring: false });
    oneTime = oneTime.add(unit);
    if (free) promoApplied = req.installationPromo.code;
  }

  // Combo: −10 % on the support plan (plan + extra users) while an internet contract is active.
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
  const rate = d(req.supportPlan?.itbmsRate ?? req.internetPlan?.itbmsRate ?? "0.07");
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
