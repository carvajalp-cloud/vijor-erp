import { firstDayOf, MAX_PERIOD_WALK, minPeriod, nextPeriod, parseDate, parsePeriod, periodEnd, periodOfDate, periodsBetween } from "./time.js";

/**
 * Accounting periods (CONTRACT §8.1.4, D9–D12): Panamá calendar months "YYYY-MM". A document is never
 * posted into a closed period; corrections go into the original period while it is open.
 */
export type PeriodStatus = "abierto" | "cerrado";

export interface PostingTarget {
  period: string;
  entryDate: string;
  late: boolean;
}

/** First period ≥ the given one that is not closed (bounded walk). */
function firstOpenFrom(period: string, closed: ReadonlySet<string>): string | null {
  let p = period;
  for (let i = 0; i <= MAX_PERIOD_WALK; i++) {
    if (!closed.has(p)) return p;
    p = nextPeriod(p);
  }
  return null;
}

/** D11: the document's own period when open (entry date = document date), else the first open period after it (its first day, late). */
export function postingTarget(docDate: string, closed: ReadonlySet<string>): PostingTarget {
  const own = periodOfDate(docDate);
  const period = firstOpenFrom(own, closed);
  if (period === null) throw new RangeError(`no open period after ${own}`);
  if (period === own) return { period, entryDate: docDate, late: false };
  return { period, entryDate: firstDayOf(period), late: true };
}

export type CloseCheck = { ok: true } | { ok: false; code: "periodo_en_curso" | "ya_cerrado" | "documentos_pendientes" | "datos_en_camino" };

/** D10: checks in order ya_cerrado, periodo_en_curso (Panamá end of month), documentos_pendientes, datos_en_camino. */
export function canClose(period: string, now: Date, state: { status: PeriodStatus; pendingDocuments: number; lag: number }): CloseCheck {
  if (state.status === "cerrado") return { ok: false, code: "ya_cerrado" };
  if (now.getTime() < periodEnd(period).getTime()) return { ok: false, code: "periodo_en_curso" };
  if (state.pendingDocuments > 0) return { ok: false, code: "documentos_pendientes" };
  if (state.lag > 0) return { ok: false, code: "datos_en_camino" };
  return { ok: true };
}

export type ReopenCheck = { ok: true } | { ok: false; code: "ya_abierto" };

/** D11: only a closed period reopens (the reason length is validated by the DTO). */
export function canReopen(state: { status: PeriodStatus }): ReopenCheck {
  return state.status === "abierto" ? { ok: false, code: "ya_abierto" } : { ok: true };
}

/**
 * D12 / minor 6: a reversal (and its repost) goes into the original entry's period with its entry date
 * while that period is open; else into the first open period ≥ the current Panamá period, entry date =
 * `today` when that is the current period, else that period's first day. null → 409 `sin_periodo_abierto`.
 */
export function reversalTarget(entryPeriod: string, entryDate: string, closed: ReadonlySet<string>, today: string): { period: string; entryDate: string } | null {
  parsePeriod(entryPeriod);
  parseDate(entryDate);
  if (!closed.has(entryPeriod)) return { period: entryPeriod, entryDate };
  const current = periodOfDate(today);
  const period = firstOpenFrom(current, closed);
  if (period === null) return null;
  return { period, entryDate: period === current ? today : firstDayOf(period) };
}

/**
 * D13 / B3 b: `rango` (journal, ITBMS, ITBMS detail) is provisional when any month of [from, to] is not
 * closed; `saldos` (trial balance, ledger, receivables, which carry opening balances) when any month of
 * [min(firstPeriod, from), to] is not closed. `firstPeriod` = month of the oldest source document.
 */
export function isProvisional(kind: "rango" | "saldos", from: string, to: string, firstPeriod: string | null, closed: ReadonlySet<string>): boolean {
  const start = kind === "saldos" && firstPeriod !== null ? minPeriod(firstPeriod, from) : from;
  return periodsBetween(start, to).some((p) => !closed.has(p));
}
