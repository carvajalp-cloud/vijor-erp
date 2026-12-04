/**
 * Phase 8 — renewals ("vencimientos"): licences, warranties, domains, certificates and manufacturer support per
 * customer account, with the 60-day notice of the manual ("la supervisora llama por renovaciones"). Pure, no I/O.
 * Panamá is UTC−5 all year.
 */
export const RENEWAL_KINDS = ["licencia_microsoft", "licencia_fortinet", "licencia_antivirus", "licencia_otra", "garantia_equipo", "soporte_fabricante", "dominio", "certificado_ssl", "enlace_carrier", "otro"] as const;
export type RenewalKind = (typeof RENEWAL_KINDS)[number];

export const RENEWAL_STATUSES = ["vigente", "renovado", "no_renovar", "cancelado"] as const;
export type RenewalStatus = (typeof RENEWAL_STATUSES)[number];

/** What the ERP shows: `cerrado` = renewed, not renewed or cancelled (kept for history). */
export type RenewalState = "al_dia" | "por_vencer" | "vencido" | "cerrado";

export const DEFAULT_NOTICE_DAYS = 60;

const DAY_MS = 86_400_000;
const OFFSET_MS = -5 * 3_600_000;

/** Panamá calendar day number (days since epoch) of an instant. */
function panamaDay(d: Date): number {
  return Math.floor((d.getTime() + OFFSET_MS) / DAY_MS);
}

/** "2027-02-15" → the end of that Panamá day (23:59:59.999), the instant a renewal stops covering. */
export function expiryInstant(date: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`invalid date ${date}`);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const utcMidnight = Date.UTC(y, m - 1, d);
  const check = new Date(utcMidnight);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) throw new RangeError(`invalid date ${date}`);
  return new Date(utcMidnight - OFFSET_MS + DAY_MS - 1);
}

/** The Panamá date of an instant, "YYYY-MM-DD". */
export function panamaDate(d: Date): string {
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole Panamá days from today to the expiry day (0 = expires today, negative = expired). */
export function daysLeft(expiresAt: Date, now: Date): number {
  return panamaDay(expiresAt) - panamaDay(now);
}

export function renewalState(r: { status: RenewalStatus; expiresAt: Date; noticeDays: number }, now: Date): RenewalState {
  if (r.status !== "vigente") return "cerrado";
  const left = daysLeft(r.expiresAt, now);
  if (left < 0) return "vencido";
  if (left <= r.noticeDays) return "por_vencer";
  return "al_dia";
}

export class RenewalError extends Error {
  constructor(
    public readonly code: "fecha_invalida" | "renovacion_cerrada" | "fecha_no_posterior",
    message: string,
  ) {
    super(message);
  }
}

/** Renewing closes the current row and opens the next term, which must end after the current one. */
export function checkRenewal(current: { status: RenewalStatus; expiresAt: Date }, newExpiry: Date): void {
  if (current.status !== "vigente") throw new RenewalError("renovacion_cerrada", "Este vencimiento ya está cerrado; renueva el registro vigente.");
  if (panamaDay(newExpiry) <= panamaDay(current.expiresAt)) throw new RenewalError("fecha_no_posterior", "La nueva fecha de vencimiento debe ser posterior a la actual.");
}

/** Default next term for the form: same day, `months` later (clamped to the month's last day). */
export function suggestNextExpiry(expiresAt: Date, months = 12): string {
  const [y, m, d] = panamaDate(expiresAt).split("-").map(Number) as [number, number, number];
  const targetMonth = m - 1 + months;
  const ty = y + Math.floor(targetMonth / 12);
  const tm = ((targetMonth % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${String(tm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Counts for the dashboard: what expires in the notice window, what already expired, per state. */
export function summarize(rows: { status: RenewalStatus; expiresAt: Date; noticeDays: number }[], now: Date): Record<RenewalState, number> {
  const out: Record<RenewalState, number> = { al_dia: 0, por_vencer: 0, vencido: 0, cerrado: 0 };
  for (const r of rows) out[renewalState(r, now)]++;
  return out;
}
