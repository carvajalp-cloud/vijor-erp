import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { type SQL, and, asc, eq, gte, isNull, lte, sql } from "drizzle-orm";

import {
  ITBMS_NOTE,
  type ItbmsDetailRow,
  type ItbmsMonth,
  type LedgerLine,
  type LedgerRow,
  type PostedDoc,
  ReportInvariantError,
  type TbLine,
  abs,
  isNegative,
  isProvisional,
  itbmsDetail,
  itbmsSummary,
  ledger,
  paDate,
  periodOfDate,
  receivables,
  trialBalance,
} from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";

import { PeriodsService } from "./periods.service.js";
import { docFromJson } from "./posting.service.js";
import { type ContaDb, type ContaEnv, fail } from "./support.js";

/** Rows are read from the database in batches of this size (D13: never the whole file in memory). */
export const BATCH = 500;

export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  kind: string;
}

/** A synthetic line before every range (period "0000-01") that carries a signed balance into the domain's `ledger`. */
function carry(balance: string): LedgerLine {
  return {
    period: "0000-01",
    entryDate: "0000-01-01",
    number: "",
    description: "",
    debit: isNegative(balance) ? "0.00" : balance,
    credit: isNegative(balance) ? abs(balance) : "0.00",
  };
}

/**
 * Reports (§5.1, D13, D14) built through `src/domain/reports.ts` and `itbms.ts` from line and document snapshots,
 * never from the current chart; RUC/DV resolved through `customer_rm` only for `third_party_pending` documents.
 */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(PeriodsService) private readonly periods: PeriodsService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  assertRange(from: string, to: string): void {
    if (from > to) throw fail.badRequest("rango_invalido");
  }

  /** The first month with a source document (D13 "saldos" provisional rule). */
  async firstPeriod(): Promise<string | null> {
    const [r] = await this.db
      .select({ p: sql<string | null>`min(${schema.sourceDocuments.period})` })
      .from(schema.sourceDocuments)
      .where(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID));
    return r?.p ?? null;
  }

  async provisional(kind: "rango" | "saldos", from: string, to: string): Promise<boolean> {
    const [first, closed] = await Promise.all([kind === "saldos" ? this.firstPeriod() : Promise.resolve(null), this.periods.closedSet()]);
    return isProvisional(kind, from, to, first, closed);
  }

  async oldestSourceAt(): Promise<string | null> {
    const [r] = await this.db
      .select({ at: sql<Date | string | null>`min(${schema.sourceDocuments.documentAt})` })
      .from(schema.sourceDocuments)
      .where(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID));
    return r?.at ? new Date(r.at).toISOString() : null;
  }

  // ---------------------------------------------------------------- trial balance

  async trialBalance(from: string, to: string) {
    this.assertRange(from, to);
    const t = this.env.TENANT_ID;
    const accounts = await this.db
      .select({ id: schema.chartAccounts.id, code: schema.chartAccounts.code, name: schema.chartAccounts.name, kind: schema.chartAccounts.kind })
      .from(schema.chartAccounts)
      .where(eq(schema.chartAccounts.tenantId, t));
    // pre-aggregated per (account, period): a few hundred rows at most; snapshots of the latest line of each group
    const res = await this.db.execute(sql`
      select l.account_id, e.period,
             sum(l.debit)::numeric(14,2)::text as debit, sum(l.credit)::numeric(14,2)::text as credit,
             (array_agg(l.account_code order by e.entry_date desc, e.number desc, l.line_no desc))[1] as code,
             (array_agg(l.account_name order by e.entry_date desc, e.number desc, l.line_no desc))[1] as name
      from journal_lines l join journal_entries e on e.id = l.entry_id
      where l.tenant_id = ${t} and e.period <= ${to}
      group by l.account_id, e.period`);
    const lines: TbLine[] = (res.rows as Record<string, string>[]).map((r) => ({
      accountId: String(r["account_id"]),
      period: String(r["period"]),
      debit: String(r["debit"]),
      credit: String(r["credit"]),
      accountCode: r["code"] ?? undefined,
      accountName: r["name"] ?? undefined,
    }));
    let tb: ReturnType<typeof trialBalance>;
    try {
      tb = trialBalance(accounts, lines, from, to);
    } catch (err) {
      if (!(err instanceof ReportInvariantError)) throw err;
      // a defect (the DB CHECKs keep every entry balanced): 500, detail only in the log
      this.log.error({ from, to, detail: err.message }, "trial balance invariant broken");
      throw fail.internal();
    }
    return {
      from,
      to,
      provisional: await this.provisional("saldos", from, to),
      rows: tb.rows.map((r) => ({ code: r.code, name: r.name, kind: r.kind, opening: r.opening, debit: r.debit, credit: r.credit, closing: r.closing })),
      totals: tb.totals,
    };
  }

  // ---------------------------------------------------------------- ledger

  async ledgerAccount(code: string): Promise<LedgerAccount> {
    const [a] = await this.db
      .select({ id: schema.chartAccounts.id, code: schema.chartAccounts.code, name: schema.chartAccounts.name, kind: schema.chartAccounts.kind })
      .from(schema.chartAccounts)
      .where(and(eq(schema.chartAccounts.tenantId, this.env.TENANT_ID), eq(schema.chartAccounts.code, code)));
    if (!a) throw fail.notFound("No encontramos esa cuenta.");
    return a;
  }

  async ledgerOpening(account: LedgerAccount, from: string): Promise<string> {
    const [r] = await this.db
      .select({
        debit: sql<string>`coalesce(sum(${schema.journalLines.debit}), 0)::numeric(14,2)::text`,
        credit: sql<string>`coalesce(sum(${schema.journalLines.credit}), 0)::numeric(14,2)::text`,
      })
      .from(schema.journalLines)
      .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
      .where(and(eq(schema.journalLines.tenantId, this.env.TENANT_ID), eq(schema.journalLines.accountId, account.id), sql`${schema.journalEntries.period} < ${from}`));
    return ledger(account, [{ period: "0000-01", entryDate: "0000-01-01", number: "", description: "", debit: r?.debit ?? "0.00", credit: r?.credit ?? "0.00" }], from, from).closing;
  }

  /** Ledger rows of [from, to] in batches, each carrying the running balance from the previous batch. */
  async *ledgerBatches(account: LedgerAccount, from: string, to: string, opening: string): AsyncGenerator<LedgerRow[]> {
    const l = schema.journalLines;
    const e = schema.journalEntries;
    const sd = schema.sourceDocuments;
    const cr = schema.customerRm;
    let balance = opening;
    let cursor: { entryDate: string; number: string; lineNo: number } | null = null;
    for (;;) {
      const conds: SQL[] = [eq(l.tenantId, this.env.TENANT_ID), eq(l.accountId, account.id), gte(e.period, from), lte(e.period, to)];
      if (cursor) conds.push(sql`(${e.entryDate}, ${e.number}, ${l.lineNo}) > (${cursor.entryDate}, ${cursor.number}, ${cursor.lineNo})`);
      const rows = await this.db
        .select({
          period: e.period,
          entryDate: e.entryDate,
          number: e.number,
          lineNo: l.lineNo,
          documentNumber: sd.documentNumber,
          thirdPartyName: l.thirdPartyName,
          ruc: sql<string | null>`case when ${sd.thirdPartyPending} then ${cr.ruc} else ${l.thirdPartyRuc} end`,
          dv: sql<string | null>`case when ${sd.thirdPartyPending} then ${cr.dv} else ${l.thirdPartyDv} end`,
          description: l.description,
          debit: l.debit,
          credit: l.credit,
        })
        .from(l)
        .innerJoin(e, eq(e.id, l.entryId))
        .leftJoin(sd, eq(sd.id, e.sourceDocumentId))
        .leftJoin(cr, eq(cr.accountId, l.thirdPartyAccountId))
        .where(and(...conds))
        .orderBy(asc(e.entryDate), asc(e.number), asc(l.lineNo))
        .limit(BATCH);
      if (rows.length === 0) return;
      const lines: LedgerLine[] = [
        carry(balance),
        ...rows.map((r) => ({
          period: r.period,
          entryDate: r.entryDate,
          number: r.number,
          lineNo: r.lineNo,
          documentNumber: r.documentNumber ?? undefined,
          thirdPartyName: r.thirdPartyName ?? undefined,
          thirdPartyRuc: r.ruc ?? undefined,
          thirdPartyDv: r.dv ?? undefined,
          description: r.description,
          debit: r.debit,
          credit: r.credit,
        })),
      ];
      const part = ledger(account, lines, from, to);
      balance = part.closing;
      yield part.rows;
      const last = rows[rows.length - 1];
      if (!last || rows.length < BATCH) return;
      cursor = { entryDate: last.entryDate, number: last.number, lineNo: last.lineNo };
    }
  }

  async ledger(code: string, from: string, to: string) {
    this.assertRange(from, to);
    const account = await this.ledgerAccount(code);
    const opening = await this.ledgerOpening(account, from);
    const rows: LedgerRow[] = [];
    let closing = opening;
    for await (const batch of this.ledgerBatches(account, from, to, opening)) {
      rows.push(...batch);
      closing = batch[batch.length - 1]?.balance ?? closing;
    }
    return { account: { code: account.code, name: account.name, kind: account.kind }, opening, rows, closing, provisional: await this.provisional("saldos", from, to) };
  }

  // ---------------------------------------------------------------- ITBMS

  /** Posted documents (current entry not reversed) with posting period in [from, to], in batches. */
  async *postedDocs(from: string, to: string): AsyncGenerator<PostedDoc[]> {
    const sd = schema.sourceDocuments;
    const e = schema.journalEntries;
    const cr = schema.customerRm;
    let cursor: { period: string; date: string; number: string; id: string } | null = null;
    for (;;) {
      const conds: SQL[] = [
        eq(sd.tenantId, this.env.TENANT_ID),
        eq(sd.status, "contabilizado"),
        isNull(e.reversedByEntryId),
        gte(e.period, from),
        lte(e.period, to),
      ];
      if (this.env.ENV_NAME === "prod") conds.push(eq(sd.simulated, false));
      if (cursor) conds.push(sql`(${e.period}, ${sd.documentDate}, coalesce(${sd.documentNumber}, ''), ${sd.id}) > (${cursor.period}, ${cursor.date}, ${cursor.number}, ${cursor.id})`);
      const rows = await this.db
        .select({
          id: sd.id,
          data: sd.data,
          documentDate: sd.documentDate,
          documentNumber: sd.documentNumber,
          name: sd.customerName,
          ruc: sql<string | null>`case when ${sd.thirdPartyPending} then ${cr.ruc} else ${sd.customerRuc} end`,
          dv: sql<string | null>`case when ${sd.thirdPartyPending} then ${cr.dv} else ${sd.customerDv} end`,
          period: e.period,
          late: e.late,
        })
        .from(sd)
        .innerJoin(e, eq(e.id, sd.entryId))
        .leftJoin(cr, eq(cr.accountId, sd.customerAccountId))
        .where(and(...conds))
        .orderBy(asc(e.period), asc(sd.documentDate), sql`coalesce(${sd.documentNumber}, '')`, asc(sd.id))
        .limit(BATCH);
      if (rows.length === 0) return;
      yield rows.map((r) => ({
        doc: docFromJson(r.data),
        postingPeriod: r.period,
        late: r.late,
        documentDate: r.documentDate,
        thirdParty: { name: r.name ?? "", ruc: r.ruc, dv: r.dv },
      }));
      const last = rows[rows.length - 1];
      if (!last || rows.length < BATCH) return;
      cursor = { period: last.period, date: last.documentDate, number: last.documentNumber ?? "", id: last.id };
    }
  }

  async itbms(from: string, to: string): Promise<{ months: ItbmsMonth[]; note: string; provisional: boolean }> {
    this.assertRange(from, to);
    const docs: PostedDoc[] = [];
    for await (const batch of this.postedDocs(from, to)) docs.push(...batch);
    return { months: itbmsSummary(docs, from, to, this.env.ITBMS_RATE, this.env.ITBMS_RATE_SINCE), note: ITBMS_NOTE, provisional: await this.provisional("rango", from, to) };
  }

  async *itbmsDetailBatches(from: string, to: string): AsyncGenerator<ItbmsDetailRow[]> {
    for await (const batch of this.postedDocs(from, to)) yield itbmsDetail(batch, from, to, this.env.ITBMS_RATE, this.env.ITBMS_RATE_SINCE);
  }

  async itbmsDetail(from: string, to: string): Promise<{ rows: ItbmsDetailRow[]; provisional: boolean }> {
    this.assertRange(from, to);
    const rows: ItbmsDetailRow[] = [];
    for await (const batch of this.itbmsDetailBatches(from, to)) rows.push(...batch);
    return { rows, provisional: await this.provisional("rango", from, to) };
  }

  // ---------------------------------------------------------------- receivables (M11)

  async receivables(at?: string) {
    const day = at ?? paDate(new Date());
    const t = this.env.TENANT_ID;
    // one pre-aggregated line per customer (Σ debit, Σ credit) keeps memory flat; snapshots of the latest line
    const res = await this.db.execute(sql`
      select l.third_party_account_id as account_id,
             sum(l.debit)::numeric(14,2)::text as debit, sum(l.credit)::numeric(14,2)::text as credit,
             (array_agg(l.third_party_name order by e.entry_date desc, e.number desc) filter (where l.third_party_name is not null))[1] as company,
             coalesce((array_agg(l.third_party_ruc order by e.entry_date desc, e.number desc) filter (where l.third_party_ruc is not null))[1],
                      (select c.ruc from customer_rm c where c.account_id = l.third_party_account_id)) as ruc,
             coalesce((array_agg(l.third_party_dv order by e.entry_date desc, e.number desc) filter (where l.third_party_dv is not null))[1],
                      (select c.dv from customer_rm c where c.account_id = l.third_party_account_id)) as dv
      from journal_lines l join journal_entries e on e.id = l.entry_id
      where l.tenant_id = ${t} and l.role = 'cxc_clientes' and e.entry_date <= ${day}
      group by l.third_party_account_id`);
    const lines = (res.rows as Record<string, string | null>[]).map((r) => ({
      role: "cxc_clientes",
      thirdPartyAccountId: r["account_id"] ?? null,
      company: r["company"] ?? null,
      ruc: r["ruc"] ?? null,
      dv: r["dv"] ?? null,
      debit: r["debit"] ?? "0.00",
      credit: r["credit"] ?? "0.00",
      entryDate: day,
    }));
    const out = receivables(lines, day);
    const period = periodOfDate(day);
    return { at: day, provisional: await this.provisional("saldos", period, period), rows: out.rows, total: out.total };
  }
}
