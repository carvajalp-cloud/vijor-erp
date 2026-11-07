import { createHash, randomInt } from "node:crypto";

/** Numbering: COT-2026-0001 / CON-2026-0001 — a counter per kind and year lives in the `counters` table. */
export function formatNumber(prefix: "COT" | "CON", year: number, value: number): string {
  return `${prefix}-${year}-${String(value).padStart(4, "0")}`;
}

export const CONTRACT_TERM_MONTHS = 12;

/** End of term: same day, N months later (clamped to the month's last day). */
export function termEnd(startAt: Date, months = CONTRACT_TERM_MONTHS): Date {
  const d = new Date(startAt.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** OTP policy for the digital signature: 6 digits, 10 minutes, 5 attempts, single use. */
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashOtp(code: string, contractId: string): string {
  return createHash("sha256").update(`${contractId}:${code}`).digest("hex");
}

export interface OtpRecord {
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  consumedAt: Date | null;
}
export type OtpVerdict = { ok: true } | { ok: false; reason: "expired" | "consumed" | "too_many_attempts" | "mismatch" };

export function verifyOtp(record: OtpRecord, code: string, contractId: string, now: Date): OtpVerdict {
  if (record.consumedAt) return { ok: false, reason: "consumed" };
  if (record.expiresAt <= now) return { ok: false, reason: "expired" };
  if (record.attempts >= OTP_MAX_ATTEMPTS) return { ok: false, reason: "too_many_attempts" };
  if (hashOtp(code, contractId) !== record.codeHash) return { ok: false, reason: "mismatch" };
  return { ok: true };
}

export function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** Panamá RUC + DV as typed by customers: "155586305-2-2014" and "26"; we only normalise spacing/case. */
export function normalizeRuc(ruc: string): string {
  return ruc.trim().toUpperCase().replace(/\s+/g, "");
}
