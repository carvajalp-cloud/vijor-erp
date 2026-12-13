import { Inject, Injectable } from "@nestjs/common";
import type { Touch } from "@vijor/events";
import { DB, ENV } from "@vijor/service-kit";
import { and, eq, gte, inArray, lt, ne } from "drizzle-orm";

import {
  ATTRIBUTION_CSV_HEADERS,
  type AttributionGroupBy,
  type AttributionModel,
  type LeadFacts,
  attributionCsvFilename,
  attributionCsvRows,
  attributionReport,
  funnelByLead,
} from "../domain/report.js";
import { DAY_MS, isoDatePa, parseDatePa } from "../domain/time.js";
import { CHANNEL_KEYS, CHANNEL_LABELS, type ChannelKey } from "../domain/touch.js";
import * as schema from "../infrastructure/db/index.js";

import { type CsvCell, type MerDb, type MerEnv, NOT_FOUND, fail, toCsv } from "./support.js";

type LeadRow = typeof schema.leadRm.$inferSelect;

const asChannel = (x: string): ChannelKey => ((CHANNEL_KEYS as readonly string[]).includes(x) ? (x as ChannelKey) : "directo");
const asTouch = (x: unknown): Touch | undefined => (x && typeof x === "object" ? x : undefined);

export interface AttributionQuery {
  model: AttributionModel;
  by: AttributionGroupBy;
  from?: string | undefined;
  to?: string | undefined;
}

/** Default range: the last 90 Panamá days up to today. */
export function rangeOf(q: Pick<AttributionQuery, "from" | "to">, now = new Date()): { from: string; to: string } {
  const to = q.to ?? isoDatePa(now);
  const from = q.from ?? isoDatePa(new Date(parseDatePa(to).getTime() - 89 * DAY_MS));
  return { from, to };
}

/**
 * Attribution (CONTRACT D30–D33, F8): a lead's first/last touch and funnel to money, and the single-touch report
 * grouped by channel, source/medium or campaign over a cohort of lead creation dates (Panamá, inclusive).
 */
@Injectable()
export class AttributionService {
  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
  ) {}

  /** LeadFacts of the given lead rows (D32: contracts by their lead, revenue by the account's originating lead). */
  private async facts(leads: readonly LeadRow[]): Promise<LeadFacts[]> {
    if (leads.length === 0) return [];
    const ids = leads.map((l) => l.leadId);
    const contracts = await this.db.select().from(schema.contractRm).where(inArray(schema.contractRm.leadId, ids));
    const accounts = await this.db.select({ accountId: schema.accountRm.accountId, leadId: schema.accountRm.leadId }).from(schema.accountRm).where(inArray(schema.accountRm.leadId, ids));
    const revenue =
      accounts.length === 0
        ? []
        : await this.db
            .select({ accountId: schema.revenueRm.accountId, net: schema.revenueRm.net, collected: schema.revenueRm.collected })
            .from(schema.revenueRm)
            .where(inArray(schema.revenueRm.accountId, accounts.map((a) => a.accountId)));
    const money = funnelByLead({ contracts: contracts.map((c) => ({ leadId: c.leadId, monthlyTotal: c.monthlyTotal })), accounts, revenue });
    return leads.map((l) => {
      const m = money.get(l.leadId) ?? { contracts: 0, signedMonthly: "0.00", invoicedNet: "0.00", collected: "0.00" };
      return {
        ...m,
        leadId: l.leadId,
        stage: l.stage,
        need: l.need,
        source: l.source,
        company: l.company,
        createdAt: l.leadCreatedAt,
        first: asTouch(l.firstTouch),
        last: asTouch(l.lastTouch),
        firstChannel: asChannel(l.firstChannel),
        lastChannel: asChannel(l.lastChannel),
        firstCampaign: l.firstCampaign,
        lastCampaign: l.lastCampaign,
        visitRequested: !!l.visitRequestedAt,
        quoteSent: !!l.quoteSentAt,
      };
    });
  }

  /** `GET /leads/:id/attribution` (ERP lead panel); 404 unknown. */
  async ofLead(leadId: string) {
    const [lead] = await this.db.select().from(schema.leadRm).where(and(eq(schema.leadRm.leadId, leadId), eq(schema.leadRm.tenantId, this.env.TENANT_ID)));
    if (!lead) throw fail.notFound(NOT_FOUND.lead);
    const [f] = await this.facts([lead]);
    const view = (t: Touch | undefined, ch: ChannelKey) => (t ? { ...t, channel: ch, channelLabel: CHANNEL_LABELS[ch] } : undefined);
    const first = view(asTouch(lead.firstTouch), asChannel(lead.firstChannel));
    const last = view(asTouch(lead.lastTouch), asChannel(lead.lastChannel));
    return {
      leadId: lead.leadId,
      ...(first ? { first } : {}),
      ...(last ? { last } : {}),
      firstChannel: lead.firstChannel,
      firstChannelLabel: CHANNEL_LABELS[asChannel(lead.firstChannel)],
      lastChannel: lead.lastChannel,
      lastChannelLabel: CHANNEL_LABELS[asChannel(lead.lastChannel)],
      ...(lead.firstCampaign ? { firstCampaign: lead.firstCampaign } : {}),
      ...(lead.lastCampaign ? { lastCampaign: lead.lastCampaign } : {}),
      funnel: {
        visitRequested: !!lead.visitRequestedAt,
        quoteSent: !!lead.quoteSentAt,
        contractSigned: (f?.contracts ?? 0) > 0,
        ...((f?.contracts ?? 0) > 0 ? { signedMonthly: f?.signedMonthly } : {}),
        invoicedNet: f?.invoicedNet ?? "0.00",
        collected: f?.collected ?? "0.00",
      },
    };
  }

  /** `GET /attribution` → AttributionReport (+ the resolved range and model). */
  async report(q: AttributionQuery) {
    const { from, to } = rangeOf(q);
    const start = parseDatePa(from);
    const end = new Date(parseDatePa(to).getTime() + DAY_MS);
    const leads = await this.db
      .select()
      .from(schema.leadRm)
      .where(and(eq(schema.leadRm.tenantId, this.env.TENANT_ID), gte(schema.leadRm.leadCreatedAt, start), lt(schema.leadRm.leadCreatedAt, end), ne(schema.leadRm.stage, "spam")));
    const facts = await this.facts(leads);
    const camps = await this.db.select({ code: schema.campaigns.code, name: schema.campaigns.name }).from(schema.campaigns).where(eq(schema.campaigns.tenantId, this.env.TENANT_ID));
    const report = attributionReport(facts, q.model, q.by, new Map(camps.map((c) => [c.code.toLowerCase(), c.name])));
    return { model: q.model, by: q.by, from, to, ...report };
  }

  /** `GET /attribution.csv` (§10.8): BOM, CRLF, TOTAL row; money and counts written raw. */
  async csv(q: AttributionQuery): Promise<{ filename: string; body: string }> {
    const r = await this.report(q);
    const rows: CsvCell[][] = attributionCsvRows(r).map(([label, ...rest]) => [label ?? "", ...rest.map((v) => ({ n: v }))]);
    return { filename: attributionCsvFilename(r.model, r.by, r.from, r.to), body: toCsv([...ATTRIBUTION_CSV_HEADERS], rows) };
  }
}
