/**
 * Document numbers (CONTRACT §5.10, §17 M8, §17.4): our own `FAC-YYYY-NNNNNN` / `NC-YYYY-NNNNNN` (year = yearPa of the
 * issue instant) and the fiscal series/number we assign before the first PAC submission and reuse on retries.
 */

function assertSeq(seq: number): void {
  if (!Number.isInteger(seq) || seq <= 0) throw new RangeError(`invalid sequence ${seq}`);
}

/** Zero-padded to 6; year = yearPa(issuedAt). */
export function documentNumber(prefix: "FAC" | "NC", year: number, seq: number): string {
  assertSeq(seq);
  return `${prefix}-${year}-${String(seq).padStart(6, "0")}`;
}

/** "FE-01-<pos>" (factura) | "FE-04-<pos>" (nota de crédito referente a una factura). */
export function fiscalSeries(docKind: "factura" | "nota_credito", pointOfSale: string): string {
  return `FE-${docKind === "factura" ? "01" : "04"}-${pointOfSale}`;
}

/** Zero-padded to 10. */
export function fiscalNumber(seq: number): string {
  assertSeq(seq);
  return String(seq).padStart(10, "0");
}
