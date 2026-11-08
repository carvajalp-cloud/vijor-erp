import type { Decimal } from "./money.js";
import { d, money } from "./money.js";
import { parseDate, parsePeriod } from "./time.js";

/**
 * Reports over posted lines (CONTRACT §8.1.5). Balances are signed debit − credit. Account code and name
 * come from the line snapshots taken at posting (`account_code`, `account_name`), so a closed period's
 * file never changes when the chart is edited later (D13).
 */

export class ReportInvariantError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "ReportInvariantError";
  }
}

// ---------------------------------------------------------------- trial balance

export interface TbAccount {
  id: string;
  code: string;
  name: string;
  kind: string;
}

export interface TbLine {
  accountId: string;
  period: string;
  debit: string;
  credit: string;
  /** Snapshots of the line (latest line ≤ `to` of the account wins). */
  accountCode?: string | undefined;
  accountName?: string | undefined;
}

export interface TbRow {
  accountId: string;
  code: string;
  name: string;
  kind: string;
  opening: string;
  debit: string;
  credit: string;
  closing: string;
}

export interface TrialBalance {
  from: string;
  to: string;
  rows: TbRow[];
  totals: { opening: string; debit: string; credit: string; closing: string };
}

export function trialBalance(accounts: readonly TbAccount[], lines: readonly TbLine[], from: string, to: string): TrialBalance {
  parsePeriod(from);
  parsePeriod(to);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const acc = new Map<string, { opening: Decimal; debit: Decimal; credit: Decimal; snapPeriod: string; code?: string | undefined; name?: string | undefined }>();
  for (const l of lines) {
    if (l.period > to) continue;
    let a = acc.get(l.accountId);
    if (!a) {
      a = { opening: d(0), debit: d(0), credit: d(0), snapPeriod: "" };
      acc.set(l.accountId, a);
    }
    if (l.period < from) a.opening = a.opening.add(l.debit).sub(l.credit);
    else {
      a.debit = a.debit.add(l.debit);
      a.credit = a.credit.add(l.credit);
    }
    if (l.period >= a.snapPeriod) {
      a.snapPeriod = l.period;
      if (l.accountCode !== undefined) a.code = l.accountCode;
      if (l.accountName !== undefined) a.name = l.accountName;
    }
  }
  const rows: TbRow[] = [];
  let tOpening = d(0);
  let tDebit = d(0);
  let tCredit = d(0);
  for (const [accountId, a] of acc) {
    if (a.opening.isZero() && a.debit.isZero() && a.credit.isZero()) continue;
    const account = byId.get(accountId);
    const closing = a.opening.add(a.debit).sub(a.credit);
    rows.push({
      accountId,
      code: a.code ?? account?.code ?? "",
      name: a.name ?? account?.name ?? "",
      kind: account?.kind ?? "",
      opening: money(a.opening),
      debit: money(a.debit),
      credit: money(a.credit),
      closing: money(closing),
    });
    tOpening = tOpening.add(a.opening);
    tDebit = tDebit.add(a.debit);
    tCredit = tCredit.add(a.credit);
  }
  if (!tDebit.eq(tCredit)) throw new ReportInvariantError(`movimiento descuadrado: débitos ${money(tDebit)} ≠ créditos ${money(tCredit)}`);
  rows.sort((x, y) => (x.code < y.code ? -1 : x.code > y.code ? 1 : x.accountId < y.accountId ? -1 : x.accountId > y.accountId ? 1 : 0));
  return {
    from,
    to,
    rows,
    totals: { opening: money(tOpening), debit: money(tDebit), credit: money(tCredit), closing: money(tOpening.add(tDebit).sub(tCredit)) },
  };
}

// ---------------------------------------------------------------- ledger

export interface LedgerLine {
  period: string;
  entryDate: string;
  number: string;
  lineNo?: number | undefined;
  documentNumber?: string | undefined;
  thirdPartyName?: string | undefined;
  thirdPartyRuc?: string | undefined;
  thirdPartyDv?: string | undefined;
  description: string;
  debit: string;
  credit: string;
}

export interface LedgerRow {
  entryDate: string;
  number: string;
  documentNumber?: string | undefined;
  thirdPartyName?: string | undefined;
  thirdPartyRuc?: string | undefined;
  thirdPartyDv?: string | undefined;
  description: string;
  debit: string;
  credit: string;
  balance: string;
}

export interface Ledger<A> {
  account: A;
  opening: string;
  rows: LedgerRow[];
  closing: string;
}

function ledgerOrder(a: LedgerLine, b: LedgerLine): number {
  if (a.entryDate !== b.entryDate) return a.entryDate < b.entryDate ? -1 : 1;
  if (a.number !== b.number) return a.number < b.number ? -1 : 1;
  return (a.lineNo ?? 0) - (b.lineNo ?? 0);
}

/** Opening = Σ before `from`; rows in [from, to] ordered by (entry date, number, line no) with a running balance. */
export function ledger<A>(account: A, lines: readonly LedgerLine[], from: string, to: string): Ledger<A> {
  parsePeriod(from);
  parsePeriod(to);
  let balance = d(0);
  const inRange: LedgerLine[] = [];
  for (const l of lines) {
    if (l.period < from) balance = balance.add(l.debit).sub(l.credit);
    else if (l.period <= to) inRange.push(l);
  }
  const opening = money(balance);
  const rows: LedgerRow[] = [...inRange].sort(ledgerOrder).map((l) => {
    balance = balance.add(l.debit).sub(l.credit);
    const row: LedgerRow = { entryDate: l.entryDate, number: l.number, description: l.description, debit: money(l.debit), credit: money(l.credit), balance: money(balance) };
    if (l.documentNumber !== undefined) row.documentNumber = l.documentNumber;
    if (l.thirdPartyName !== undefined) row.thirdPartyName = l.thirdPartyName;
    if (l.thirdPartyRuc !== undefined) row.thirdPartyRuc = l.thirdPartyRuc;
    if (l.thirdPartyDv !== undefined) row.thirdPartyDv = l.thirdPartyDv;
    return row;
  });
  return { account, opening, rows, closing: money(balance) };
}

// ---------------------------------------------------------------- receivables (M11)

export interface ReceivableLine {
  role: string;
  thirdPartyAccountId: string | null;
  company: string | null;
  ruc: string | null;
  dv: string | null;
  debit: string;
  credit: string;
  entryDate: string;
}

export interface ReceivableRow {
  accountId: string;
  company: string;
  ruc: string | null;
  dv: string | null;
  balance: string;
}

/** CxC per customer at a date: Σ (debit − credit) of `cxc_clientes` lines with entryDate ≤ at; zero balances dropped. */
export function receivables(lines: readonly ReceivableLine[], at: string): { rows: ReceivableRow[]; total: string } {
  parseDate(at);
  const acc = new Map<string, { balance: Decimal; company: string; ruc: string | null; dv: string | null }>();
  for (const l of lines) {
    if (l.role !== "cxc_clientes" || l.entryDate > at) continue;
    const key = l.thirdPartyAccountId ?? "";
    let a = acc.get(key);
    if (!a) {
      a = { balance: d(0), company: "", ruc: null, dv: null };
      acc.set(key, a);
    }
    a.balance = a.balance.add(l.debit).sub(l.credit);
    if (l.company) a.company = l.company;
    if (l.ruc) a.ruc = l.ruc;
    if (l.dv) a.dv = l.dv;
  }
  const rows: ReceivableRow[] = [];
  let total = d(0);
  for (const [accountId, a] of acc) {
    if (a.balance.isZero()) continue;
    rows.push({ accountId, company: a.company, ruc: a.ruc, dv: a.dv, balance: money(a.balance) });
    total = total.add(a.balance);
  }
  rows.sort((x, y) => x.company.localeCompare(y.company, "es") || (x.accountId < y.accountId ? -1 : x.accountId > y.accountId ? 1 : 0));
  return { rows, total: money(total) };
}
