import type { Touch } from "@vijor/events";

import { d, money, sumMoney } from "./money.js";
import type { LeadSegmentFacts } from "./segment.js";
import { CHANNEL_LABELS, type ChannelKey, normalizeTouch } from "./touch.js";

/**
 * Funnel to money and single-touch attribution report (CONTRACT D31–D33, §8.2.7, §10.8).
 * Invoiced net excludes ITBMS; collected includes it and excludes ITBMS withholdings (`retencion`).
 */
export type RevenueInput =
  | { kind: "factura"; subtotal: string; discount: string }
  | { kind: "nota_credito"; subtotal: string }
  | { kind: "pago"; amount: string; paymentKind: string }
  | { kind: "reembolso"; amount: string; status: string };

const COLLECTED_PAYMENT_KINDS = new Set(["automatico", "pagina", "manual"]);
const SUBTRACTED_REFUND_STATUSES = new Set(["aprobado", "manual"]);

/** The `revenue_rm` row of one money event: invoiced net (+ invoice, − credit note) and collected (+ payment, − refund). */
export function revenueEffect(r: RevenueInput): { net: string; collected: string } {
  switch (r.kind) {
    case "factura":
      return { net: money(d(r.subtotal).sub(r.discount)), collected: "0.00" };
    case "nota_credito":
      return { net: money(d(r.subtotal).neg()), collected: "0.00" };
    case "pago":
      return { net: "0.00", collected: COLLECTED_PAYMENT_KINDS.has(r.paymentKind) ? money(d(r.amount)) : "0.00" };
    case "reembolso":
      return { net: "0.00", collected: SUBTRACTED_REFUND_STATUSES.has(r.status) ? money(d(r.amount).neg()) : "0.00" };
  }
}

export interface LeadMoney {
  contracts: number;
  signedMonthly: string;
  invoicedNet: string;
  collected: string;
}

/**
 * D32: contracts and signed monthly totals count for the lead named by `contrato.firmado.leadId`; invoiced and
 * collected revenue of an account count for the account's originating lead (`account_rm.lead_id`).
 */
export function funnelByLead(input: {
  contracts: readonly { leadId: string; monthlyTotal: string }[];
  accounts: readonly { accountId: string; leadId?: string | null | undefined }[];
  revenue: readonly { accountId: string; net: string; collected: string }[];
}): Map<string, LeadMoney> {
  const out = new Map<string, LeadMoney>();
  const get = (leadId: string): LeadMoney => {
    let m = out.get(leadId);
    if (!m) {
      m = { contracts: 0, signedMonthly: "0.00", invoicedNet: "0.00", collected: "0.00" };
      out.set(leadId, m);
    }
    return m;
  };
  for (const c of input.contracts) {
    const m = get(c.leadId);
    m.contracts += 1;
    m.signedMonthly = sumMoney([m.signedMonthly, c.monthlyTotal]);
  }
  const leadOf = new Map(input.accounts.filter((a) => !!a.leadId).map((a) => [a.accountId, a.leadId as string]));
  for (const r of input.revenue) {
    const leadId = leadOf.get(r.accountId);
    if (!leadId) continue;
    const m = get(leadId);
    m.invoicedNet = sumMoney([m.invoicedNet, r.net]);
    m.collected = sumMoney([m.collected, r.collected]);
  }
  return out;
}

/** One lead as segments and the report see it (built by the app lane from `lead_rm` + `funnelByLead`). */
export interface LeadFacts extends LeadMoney, LeadSegmentFacts {
  leadId: string;
  createdAt: Date;
  first?: Touch | undefined;
  last?: Touch | undefined;
  firstChannel: ChannelKey;
  lastChannel: ChannelKey;
  firstCampaign?: string | null | undefined;
  lastCampaign?: string | null | undefined;
  visitRequested: boolean;
  quoteSent: boolean;
}

export type AttributionModel = "primer" | "ultimo";
export type AttributionGroupBy = "canal" | "fuente" | "campana";

export interface AttributionRow {
  key: string;
  label: string;
  leads: number;
  visits: number;
  quotes: number;
  contracts: number;
  signedMonthly: string;
  invoicedNet: string;
  collected: string;
}

export interface AttributionReport {
  rows: AttributionRow[];
  totals: Omit<AttributionRow, "key" | "label">;
}

export const NO_SOURCE_KEY = "(directo)";
export const NO_CAMPAIGN_KEY = "(sin campaña)";

function groupOf(lead: LeadFacts, model: AttributionModel, by: AttributionGroupBy, campaignNames: ReadonlyMap<string, string>): { key: string; label: string } {
  const first = model === "primer";
  if (by === "canal") {
    const ch = first ? lead.firstChannel : lead.lastChannel;
    return { key: ch, label: CHANNEL_LABELS[ch] };
  }
  if (by === "fuente") {
    const t = normalizeTouch(first ? lead.first : lead.last);
    if (!t?.source && !t?.medium) return { key: NO_SOURCE_KEY, label: NO_SOURCE_KEY };
    const key = `${t.source ?? "(sin fuente)"} / ${t.medium ?? "(sin medio)"}`;
    return { key, label: key };
  }
  const code = (first ? lead.firstCampaign : lead.lastCampaign)?.toLowerCase();
  if (!code) return { key: NO_CAMPAIGN_KEY, label: NO_CAMPAIGN_KEY };
  return { key: code, label: campaignNames.get(code) ?? code };
}

const emptyTotals = (): AttributionReport["totals"] => ({
  leads: 0,
  visits: 0,
  quotes: 0,
  contracts: 0,
  signedMonthly: "0.00",
  invoicedNet: "0.00",
  collected: "0.00",
});

function add(acc: AttributionReport["totals"], lead: LeadFacts): void {
  acc.leads += 1;
  acc.visits += lead.visitRequested ? 1 : 0;
  acc.quotes += lead.quoteSent ? 1 : 0;
  acc.contracts += lead.contracts;
  acc.signedMonthly = sumMoney([acc.signedMonthly, lead.signedMonthly]);
  acc.invoicedNet = sumMoney([acc.invoicedNet, lead.invoicedNet]);
  acc.collected = sumMoney([acc.collected, lead.collected]);
}

/** Rows sorted by contracts desc, leads desc, label (es). */
export function attributionReport(
  leads: readonly LeadFacts[],
  model: AttributionModel,
  by: AttributionGroupBy,
  campaignNames: ReadonlyMap<string, string>,
): AttributionReport {
  const rows = new Map<string, AttributionRow>();
  const totals = emptyTotals();
  for (const lead of leads) {
    const { key, label } = groupOf(lead, model, by, campaignNames);
    let row = rows.get(key);
    if (!row) {
      row = { key, label, ...emptyTotals() };
      rows.set(key, row);
    }
    add(row, lead);
    add(totals, lead);
  }
  const sorted = [...rows.values()].sort((a, b) => b.contracts - a.contracts || b.leads - a.leads || a.label.localeCompare(b.label, "es"));
  return { rows: sorted, totals };
}

/** §10.8 headers of `vijor-atribucion-<model>-<by>-<from>_<to>.csv`. */
export const ATTRIBUTION_CSV_HEADERS = [
  "Grupo",
  "Leads",
  "Visitas solicitadas",
  "Cotizaciones",
  "Contratos firmados",
  "Mensualidad firmada",
  "Facturado sin ITBMS",
  "Cobrado",
] as const;

/** Cell values (unescaped) of the CSV body + TOTAL row; the app lane escapes and streams them. */
export function attributionCsvRows(report: AttributionReport): string[][] {
  const line = (label: string, r: AttributionReport["totals"]): string[] => [
    label,
    String(r.leads),
    String(r.visits),
    String(r.quotes),
    String(r.contracts),
    r.signedMonthly,
    r.invoicedNet,
    r.collected,
  ];
  return [...report.rows.map((r) => line(r.label, r)), line("TOTAL", report.totals)];
}

export function attributionCsvFilename(model: AttributionModel, by: AttributionGroupBy, from: string, to: string): string {
  return `vijor-atribucion-${model}-${by}-${from}_${to}.csv`;
}
