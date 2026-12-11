/**
 * Home page 2027 (phase 10): pure helpers. Prices come from catalogo as decimal strings; the arithmetic is done in
 * integer cents (never floats on money). Contract figures are named constants that mirror the approved copy.
 */
import { whatsappLink } from "./format";

/** Contract terms shown in "Contrato claro" (approved by the owner 2026-12-08; pending the lawyer's review). */
export const CONTRACT_MONTHS = 12;
export const NOTICE_DAYS = 30;
export const LATE_PAYMENT_DAYS = 15;
export const GUARANTEE_DAYS = 30;
export const INSTALLMENTS = 3;
/** Price of the lent equipment when it is not returned or comes back damaged. */
export const EQUIPMENT_REPLACEMENT = "130.00";
/** "Negocio seguro" = vigilado + seguridad + this many asistente_365 users. */
export const NEGOCIO_SEGURO_USERS = 8;
/** Launch bonus: first month free for contracts signed by 31/01/2027 23:59 Panamá (UTC-5). Exclusive end. */
export const BONO_ENDS_AT = new Date("2027-02-01T05:00:00.000Z");
/** Founding customers (approved by the owner 2026-12-10): free installation for the first this-many businesses
 * that sign the annual contract, behind the flag `instalacion_gratis_fundadores`. */
export const FOUNDERS = 10;

/** The 2027 service codes of catalogo (Phase 9, ADR-0018). */
export const SERVICE_CODES = [
  "vigilado",
  "respaldo",
  "seguridad",
  "asistente_365",
  "wifi_resenas",
  "internet_vijor",
  "instalacion",
] as const;
export type ServiceCode = (typeof SERVICE_CODES)[number];

export function toCents(amount: string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) throw new Error(`importe inválido: ${amount}`);
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}

export function fromCents(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

export function addAmounts(...amounts: string[]): string {
  return fromCents(amounts.reduce((sum, a) => sum + toCents(a), 0));
}

export function times(amount: string, qty: number): string {
  return fromCents(toCents(amount) * qty);
}

/** Price + ITBMS at the catalogue rate ("0.07" or "0.0700"), rounded half up to the cent. */
export function withItbms(amount: string, rate: string): string {
  const bp = Math.round(Number(rate) * 10_000);
  const cents = toCents(amount);
  return fromCents(cents + Math.round((cents * bp) / 10_000));
}

/** One of `n` equal installments, rounded half up to the cent (125 / 3 → 41.67). */
export function installment(amount: string, n = INSTALLMENTS): string {
  return fromCents(Math.round(toCents(amount) / n));
}

/** "US$25" for whole amounts, "US$26.75" otherwise. */
export function usd(amount: string): string {
  const cents = toCents(amount);
  return cents % 100 === 0 ? `US$${cents / 100}` : `US$${fromCents(cents)}`;
}

/** Replaces {name} placeholders of a message from es-PA.json. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (all, key: string) => (key in vars ? String(vars[key]) : all));
}

/** wa.me link with the message already written (encodeURIComponent through whatsappLink). */
export function waLink(number: string, text: string): string {
  return whatsappLink(number, text);
}

/** The bonus shows only while its flag is ON and before the deadline (it switches itself off). */
export function bonoOpen(flagOn: boolean, at: Date = new Date()): boolean {
  return flagOn && at.getTime() < BONO_ENDS_AT.getTime();
}

export interface HomePrices {
  vigilado: string | null;
  respaldo: string | null;
  seguridad: string | null;
  asistente: string | null;
  wifi: string | null;
  instalacion: string | null;
  itbmsRate: string;
}

export interface ServiceLike {
  code: string;
  price: string | null;
  pricing: string;
  itbmsRate: string;
  active: boolean;
}

function priceOf(services: ServiceLike[], code: ServiceCode): string | null {
  const s = services.find((x) => x.code === code && x.active);
  return s && s.pricing === "lista" ? s.price : null;
}

export function homePrices(services: ServiceLike[]): HomePrices {
  return {
    vigilado: priceOf(services, "vigilado"),
    respaldo: priceOf(services, "respaldo"),
    seguridad: priceOf(services, "seguridad"),
    asistente: priceOf(services, "asistente_365"),
    wifi: priceOf(services, "wifi_resenas"),
    instalacion: priceOf(services, "instalacion"),
    itbmsRate: services.find((s) => s.code === "vigilado")?.itbmsRate ?? "0.07",
  };
}

/** Negocio seguro = vigilado + seguridad + 8 × asistente_365 (116 with the 2027 list prices). */
export function negocioSeguro(p: HomePrices): string | null {
  if (!p.vigilado || !p.seguridad || !p.asistente) return null;
  return addAmounts(p.vigilado, p.seguridad, times(p.asistente, NEGOCIO_SEGURO_USERS));
}

/** First year with Vigilado for a founding customer: the installation is free, only the paid months. */
export function firstYearFounder(p: HomePrices, bono: boolean): string | null {
  if (!p.vigilado) return null;
  return times(p.vigilado, CONTRACT_MONTHS - (bono ? 1 : 0));
}

/** First year with Vigilado: installation + the paid months (the bonus month is free). */
export function firstYear(p: HomePrices, bono: boolean): string | null {
  if (!p.vigilado || !p.instalacion) return null;
  return addAmounts(p.instalacion, times(p.vigilado, CONTRACT_MONTHS - (bono ? 1 : 0)));
}
