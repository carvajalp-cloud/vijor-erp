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

// ── A1: contract template, signer identity and the signing declarations (D12, D19, D23) ──

/**
 * A3 (2026-11-21, ADR-0017): A2 + "Otros productos y servicios" (sale clauses: delivery and acceptance, title and risk,
 * manufacturer's warranty, 30-day workmanship warranty, returns for defects, one-time items with the first invoice,
 * vendor licence terms). A2 (2026-11-21): Conecta with a resold link (concession ASEP No. 500) or the customer's own
 * link. Contracts keep the version they were issued with (`contracts.template_version`); their stored PDF is never
 * re-rendered.
 */
export const CONTRACT_TEMPLATE_VERSION = "2026-11-A3";
/** Templates whose signing declarations are the A1 set (annexes A and B, remote-access clause), oldest first. */
/**
 * A4 (Phase 9, ADR-0018): the 2027 services contract — 12 months, gateway in comodato, fixed early-cancellation charge,
 * Internet Vijor under concession No. 500 with the carrier named. Only contracts with `priceTerms.services` use it; the
 * others keep CONTRACT_TEMPLATE_VERSION.
 */
export const SERVICES_TEMPLATE_VERSION = "2027-01-A4";
/** A5 (Phase 10): the services template that follows the 2027 page (snapshot with `services.conditions`). */
export const SERVICES_TEMPLATE_VERSION_A5 = "2027-01-A5";
/** A6 (Phase 14): A5 + Anexo C (Servidores), only for contracts with `servidores_*` lines. */
export const SERVICES_TEMPLATE_VERSION_A6 = "2027-01-A6";
export const A1_DECLARATION_TEMPLATES: readonly string[] = ["2026-11-A1", "2026-11-A2", "2026-11-A3", SERVICES_TEMPLATE_VERSION, SERVICES_TEMPLATE_VERSION_A5, SERVICES_TEMPLATE_VERSION_A6];
/** Phase 14: the snapshot has a server plan line (Anexo C applies). */
export function hasServerPlans(lines: readonly { code: string }[] | undefined): boolean {
  return (lines ?? []).some((l) => l.code.startsWith("servidores_"));
}
/** The template a new contract is issued with. */
export function templateFor(terms: { services?: { conditions?: unknown; lines?: readonly { code: string }[] } | undefined } | null | undefined): string {
  if (terms?.services) {
    if (!terms.services.conditions) return SERVICES_TEMPLATE_VERSION;
    return hasServerPlans(terms.services.lines) ? SERVICES_TEMPLATE_VERSION_A6 : SERVICES_TEMPLATE_VERSION_A5;
  }
  return CONTRACT_TEMPLATE_VERSION;
}
export const LEGACY_DECLARATIONS_VERSION = "2026-11-A1-anterior";
export const SIGNER_ID_TYPES = ["cedula", "pasaporte", "ruc"] as const;
export type SignerIdType = (typeof SIGNER_ID_TYPES)[number];
export const SIGNER_ID_LABEL: Record<SignerIdType, string> = { cedula: "Cédula", pasaporte: "Pasaporte", ruc: "RUC" };
const CEDULA = /^(?:PE|E|N|(?:1[0-3]|[1-9])(?:AV|PI)?)-\d{1,5}-\d{1,6}$/;
const PASAPORTE = /^[A-Z0-9]{5,20}$/;
const RUC = /^[A-Z0-9]{1,12}(?:-[A-Z0-9]{1,12}){1,4}$/;

/** Uppercase, no spaces, single hyphens; null when the format is not a Panamá cédula, a passport number or a RUC. */
export function normalizeSignerId(type: SignerIdType, raw: string): string | null {
  const v = raw.trim().toUpperCase().replace(/\s+/g, "").replace(/-{2,}/g, "-");
  const re = type === "cedula" ? CEDULA : type === "pasaporte" ? PASAPORTE : RUC;
  return re.test(v) ? v : null;
}

export interface Declaration {
  key: "aceptacion" | "facultades" | "acceso_remoto";
  text: string;
}

/** The three declarations of D23, served by GET /contracts/:id/public and stored verbatim. Legacy set for contracts issued before A1. */
export function signingDeclarations(c: { company: string; number: string; templateVersion: string | null }): { version: string; items: Declaration[] } {
  const facultades: Declaration = { key: "facultades", text: `Declaro que tengo facultades para obligar a ${c.company} con esta firma y que los datos de identidad que escribí son verdaderos.` };
  if (c.templateVersion !== null && A1_DECLARATION_TEMPLATES.includes(c.templateVersion)) {
    return {
      // the contract's own version: an A1 contract signed after A2 shipped keeps "2026-11-A1"
      version: c.templateVersion,
      items: [
        {
          key: "aceptacion",
          text: `He leído el contrato ${c.number} y sus anexos A (acuerdo de confidencialidad) y B (tratamiento de datos personales), y los acepto en nombre de ${c.company}. Acepto firmarlos con el código de verificación de un solo uso que recibí.`,
        },
        facultades,
        {
          key: "acceso_remoto",
          text: `Autorizo expresamente a Vijor Networks, S.A. a acceder de forma remota a los equipos y sistemas de ${c.company}, con el alcance y las condiciones de la cláusula «Acceso remoto y custodia de credenciales» del contrato.`,
        },
      ],
    };
  }
  return {
    version: LEGACY_DECLARATIONS_VERSION,
    items: [
      { key: "aceptacion", text: `He leído el contrato ${c.number} y el acuerdo de confidencialidad anexo, y los acepto en nombre de ${c.company}. Acepto firmarlos con el código de verificación de un solo uso que recibí.` },
      facultades,
      { key: "acceso_remoto", text: `Autorizo expresamente a Vijor Networks, S.A. a acceder de forma remota a los equipos y sistemas de ${c.company} para prestar el servicio contratado.` },
    ],
  };
}
