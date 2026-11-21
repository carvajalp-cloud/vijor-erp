import type { QuotePublic } from "./ventas";

export interface SplitRow {
  key: "unico" | "mensual";
  subtotal: string;
  itbms: string;
  total: string;
}

/**
 * A3 (ADR-0017): the rows of «Resumen de pagos» on the public quote: the one-time part and the monthly part, each with
 * its ITBMS, only when it is not zero. The amounts come from ventas (never computed here); [] when ventas sent no split.
 */
export function splitRows(q: Pick<QuotePublic, "split">): SplitRow[] {
  if (!q.split) return [];
  const rows: SplitRow[] = [];
  if (Number(q.split.oneTime.total) > 0) rows.push({ key: "unico", ...q.split.oneTime });
  if (Number(q.split.monthly.total) > 0) rows.push({ key: "mensual", ...q.split.monthly });
  return rows;
}

/** A quote with no monthly part is a one-time sale: its total is «Total (pago único)» and no monthly row is shown. */
export function oneTimeOnly(q: Pick<QuotePublic, "monthlyTotal">): boolean {
  return !(Number(q.monthlyTotal) > 0);
}
