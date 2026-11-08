/**
 * Display helpers of the portal (pure). Panamá is UTC-5 all year: calendar days are computed on the instant shifted by
 * five hours, clock texts with Intl and the zone (never the server's local time). Money is shown from the services'
 * decimal strings without floating point: the portal never computes a balance (D28), it only adds displayed amounts
 * in whole cents for the "Vencido" line of Inicio.
 */
export const PANAMA_TZ = "America/Panama";
const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000;

export interface Money {
  amount: string;
  currency: string;
}

function instant(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Panamá calendar day `YYYY-MM-DD` of an instant ("" for an invalid value). */
export function panamaDay(value: string | Date): string {
  const d = instant(value);
  return d ? new Date(d.getTime() - PANAMA_OFFSET_MS).toISOString().slice(0, 10) : "";
}

const dateFormat = new Intl.DateTimeFormat("es-PA", { timeZone: PANAMA_TZ, day: "numeric", month: "short", year: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat("es-PA", { timeZone: PANAMA_TZ, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];

/** "9 nov 2026" in Panamá time; "—" when absent. A bare `YYYY-MM-DD` (a due date) is a Panamá day as written. */
export function formatDate(value: string | Date | null | undefined): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number) as [number, number, number];
    return `${d} ${MONTHS[m - 1] ?? ""} ${y}`;
  }
  const d = instant(value);
  return d ? dateFormat.format(d) : "—";
}

/** "9 nov 2026, 9:00 a. m." in Panamá time; "—" when absent. */
export function formatDateTime(value: string | Date | null | undefined): string {
  const d = instant(value);
  return d ? dateTimeFormat.format(d) : "—";
}

/** "1,234.50" from "1234.5" or "-12" (no floating point). */
function groupDecimal(amount: string): string | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) return null;
  const [, sign = "", int = "0", frac = ""] = m;
  const cents = (frac + "00").slice(0, 2);
  const grouped = int.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${grouped}.${cents}`;
}

/** "$1,234.50" (USD, the only currency of Vijor's invoices); "—" for an absent or malformed amount. */
export function formatMoney(value: Money | string | null | undefined): string {
  const amount = typeof value === "object" && value !== null ? value.amount : value;
  if (amount === null || amount === undefined) return "—";
  const grouped = groupDecimal(amount);
  if (grouped === null) return "—";
  return grouped.startsWith("-") ? `-$${grouped.slice(1)}` : `$${grouped}`;
}

function toCents(amount: string): bigint | null {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) return null;
  const [, sign = "", int = "0", frac = ""] = m;
  const cents = BigInt(int) * 100n + BigInt((frac + "00").slice(0, 2));
  return sign === "-" ? -cents : cents;
}

/** Sum of displayed amounts in whole cents ("12.50" + "0.5" = "13.00"); malformed amounts are skipped. */
export function sumMoney(amounts: readonly string[]): string {
  let total = 0n;
  for (const a of amounts) total += toCents(a) ?? 0n;
  const negative = total < 0n;
  const abs = negative ? -total : total;
  const int = abs / 100n;
  const cents = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${int.toString()}.${cents}`;
}

/** True when the amount is greater than zero. */
export function isPositive(amount: string): boolean {
  return (toCents(amount) ?? 0n) > 0n;
}

/** "ana.perez" → "ana.perez@empresa.com" preview of the M365 alta form (lower-case, trimmed). */
export function upnPreview(alias: string, domain: string | null | undefined): string {
  const a = alias.trim().toLowerCase();
  return a && domain ? `${a}@${domain}` : "";
}

/** CONTRACT §5.1 alias rule: lower-case letters, digits, ".", "_" and "-", 1–64 chars, no ".." and no edge symbol. */
export const ALIAS_PATTERN = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;
export function aliasValid(alias: string): boolean {
  return ALIAS_PATTERN.test(alias) && !alias.includes("..");
}
