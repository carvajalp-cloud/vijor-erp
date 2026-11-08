/**
 * CSV for the accountant (CONTRACT §8.1.7, D13): UTF-8 with BOM, comma separator, CRLF line ends and a
 * trailing CRLF, decimal point. Text cells are formula-guarded (a leading `=`, `+`, `-`, `@`, tab or CR
 * gets a `'`) and quoted when they contain `,` `"` CR or LF. Amounts are passed as `{ n: "-12.50" }`
 * (numeric, written raw); a JS number is written raw too.
 */
export const CSV_BOM = "﻿";
export const CRLF = "\r\n";

export interface NumericCell {
  n: string;
}
export type CsvCell = string | number | null | undefined | NumericCell;

const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;
const NUMERIC = /^-?\d+(\.\d+)?$/;

export function num(n: string): NumericCell {
  return { n };
}

export function csvCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) throw new RangeError(`non-finite number in CSV: ${cell}`);
    return String(cell);
  }
  if (typeof cell === "object") {
    if (!NUMERIC.test(cell.n)) throw new RangeError(`invalid numeric CSV cell: ${cell.n}`);
    return cell.n;
  }
  const guarded = FORMULA_START.test(cell) ? `'${cell}` : cell;
  return NEEDS_QUOTES.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** One line including its CRLF (for streamed exports: write `CSV_BOM + csvLine(header)` first). */
export function csvLine(cells: readonly CsvCell[]): string {
  return cells.map(csvCell).join(",") + CRLF;
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  return CSV_BOM + csvLine(header) + rows.map(csvLine).join("");
}
