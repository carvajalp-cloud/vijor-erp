import { randomBytes, timingSafeEqual } from "node:crypto";

import { BadRequestException, ConflictException, ForbiddenException, GoneException, NotFoundException } from "@nestjs/common";
import type { AuthUser, Database, Tx } from "@vijor/service-kit";
import { type SQL, inArray, notInArray, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { isPositive, maxMoney, minMoney, sumMoney } from "../domain/money.js";
import type * as schema from "../infrastructure/db/index.js";
import type { BillingEnv } from "../infrastructure/env.js";

/**
 * Application helpers of facturacion that are not in the contract (WORKPACKAGES fact-app: "a helper that is not in
 * the contract goes in src/application/support.ts"). Money arithmetic is delegated to the domain (`sumMoney`,
 * `minMoney`, `maxMoney`, `isPositive`); nothing here multiplies or divides an amount.
 */
export type FactDb = Database<typeof schema>;
export type FactTx = Tx<typeof schema>;
export type FacturacionEnv = BillingEnv;

/** What a handler keeps from the envelope of the event it handles. */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

export function metaOf(envelope: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { correlationId: envelope.correlationId, causationId: envelope.id, occurredAt: envelope.occurredAt };
}

/** Error codes of CONTRACT §7.1 (+ not_found). */
export type ErrorCode =
  | "sin_medio_pago"
  | "factura_sin_saldo"
  | "cobro_en_curso"
  | "monto_invalido"
  | "no_rechazada"
  | "sin_suspension"
  | "pasarela_no_disponible"
  | "consentimiento_requerido"
  | "enlace_vencido"
  | "dev_only"
  | "modo_real"
  | "sin_terminos"
  | "retencion_invalida"
  | "sin_aviso"
  | "facturacion_desactivada"
  | "falta_penalidad"
  | "sede_sin_enlace"
  | "contrato_no_internet"
  | "credito_duplicado"
  | "not_found";

const MESSAGES: Readonly<Record<ErrorCode, string>> = {
  sin_medio_pago: "La cuenta no tiene un medio de pago activo.",
  factura_sin_saldo: "La factura no tiene saldo pendiente.",
  cobro_en_curso: "Ya hay un cobro en curso para esta factura.",
  monto_invalido: "El monto debe ser mayor que cero y no mayor que el saldo.",
  no_rechazada: "La factura no está rechazada por el proveedor de facturación electrónica.",
  sin_suspension: "La cuenta no está suspendida.",
  pasarela_no_disponible: "Ese medio de pago no está disponible.",
  consentimiento_requerido: "Debes aceptar la autorización de cobro.",
  enlace_vencido: "Este enlace venció. Escríbenos por WhatsApp y te enviamos uno nuevo.",
  dev_only: "Solo disponible en desarrollo.",
  modo_real: "No disponible con la pasarela real.",
  sin_terminos: "El contrato no tiene precios firmados: se factura a mano.",
  retencion_invalida: "La retención no puede ser mayor que el 50 % del ITBMS pendiente de la factura.",
  sin_aviso: "Esta factura todavía no tiene aviso de suspensión.",
  facturacion_desactivada: "La facturación automática está desactivada en este ambiente.",
  falta_penalidad: "Falta la penalidad que cobra el operador (con su comprobante) en una o más sedes.",
  sede_sin_enlace: "Esa sede no tiene un enlace de reventa en este contrato.",
  contrato_no_internet: "Este contrato no es de Conecta: no tiene enlaces de reventa.",
  credito_duplicado: "Ese crédito del operador ya está registrado para esa sede.",
  not_found: "No encontramos ese registro.",
};

export function problem(code: ErrorCode, message?: string, path = ""): { message: string; errors: { path: string; code: string; message: string }[] } {
  const text = message ?? MESSAGES[code];
  return { message: text, errors: [{ path, code, message: text }] };
}

/** An adapter's `GatewayUnsupportedError` (e.g. Yappy asked for an automatic method) → 400 `pasarela_no_disponible`. */
export function unsupportedGateway(err: unknown): never {
  if ((err as { name?: string } | null)?.name === "GatewayUnsupportedError") throw fail.badRequest("pasarela_no_disponible");
  throw err;
}

export const fail = {
  badRequest: (code: ErrorCode, message?: string) => new BadRequestException(problem(code, message)),
  forbidden: (code: ErrorCode, message?: string) => new ForbiddenException(problem(code, message)),
  notFound: (message?: string) => new NotFoundException(problem("not_found", message)),
  conflict: (code: ErrorCode, message?: string) => new ConflictException(problem(code, message)),
  gone: (code: ErrorCode, message?: string) => new GoneException(problem(code, message)),
};

/** Event money (§17 B2): `{ amount, currency: "USD" }`. */
export const usd = (amount: string) => ({ amount, currency: "USD" as const });

/** −x as money ("0.00" stays "0.00"). */
export function neg(x: string): string {
  const v = sumMoney([x]);
  if (v === "0.00") return v;
  return v.startsWith("-") ? v.slice(1) : `-${v}`;
}
/** a − b as money. */
export const sub = (a: string, b: string): string => sumMoney([a, neg(b)]);
export const add = (...xs: string[]): string => sumMoney(xs);
export const gt = (a: string, b: string): boolean => isPositive(sub(a, b));
export const eqMoney = (a: string, b: string): boolean => sub(a, b) === "0.00";
export const min = minMoney;
export const max = maxMoney;
export { isPositive, sumMoney };

export const iso = (x: Date | null | undefined): string | null => (x ? x.toISOString() : null);
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/** A public-page token: 48 hex characters (24 random bytes). */
export function newToken(): string {
  return randomBytes(24).toString("hex");
}

/** Constant-time comparison of a presented token with the stored one; the shape is checked first. */
export function tokenMatches(given: string | undefined, stored: string): boolean {
  if (!given || !/^[0-9a-f]{48}$/.test(given)) return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(stored, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** F2: `pg_advisory_xact_lock(hashtext('fac:'||accountId))`, held until the transaction ends. */
export async function accountLock(tx: FactTx, accountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fac:${accountId}`}))`);
}

/** §4 counters: gap-free inside the issuing transaction (first call returns 1). */
export async function nextNumber(tx: FactTx, series: string): Promise<number> {
  const res = await tx.execute(
    sql`insert into fiscal_counters (series, next_value) values (${series}, 2) on conflict (series) do update set next_value = fiscal_counters.next_value + 1, updated_at = now() returning next_value - 1 as value`,
  );
  const row = (res as unknown as { rows: { value: number | string }[] }).rows[0];
  return Number(row?.value ?? 1);
}

const PG_UNIQUE_VIOLATION = "23505";
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

export function actorOf(user: AuthUser | undefined): { kind: "user"; id: string } | { kind: "system" } {
  return user ? { kind: "user", id: user.sub } : { kind: "system" };
}

/**
 * Which accounts a sweep stage may touch: one account (dev run / fixtures), or every account except the dev holds
 * (§17 H1b: the interval run and `/jobs/billing/run` skip held accounts).
 */
export interface Scope {
  only?: string | undefined;
  excluded: readonly string[];
}
export const ALL_ACCOUNTS: Scope = { excluded: [] };
export const oneAccount = (accountId: string): Scope => ({ only: accountId, excluded: [] });

/** The SQL condition of a scope on an `account_id` column (undefined = no restriction). */
export function inScope(column: PgColumn, scope: Scope): SQL | undefined {
  if (scope.only) return inArray(column, [scope.only]);
  if (scope.excluded.length > 0) return notInArray(column, [...scope.excluded]);
  return undefined;
}

export function scopeAllows(scope: Scope, accountId: string): boolean {
  if (scope.only) return scope.only === accountId;
  return !scope.excluded.includes(accountId);
}

/** Public links (site) and staff links (ERP). */
export const links = {
  invoice: (env: FacturacionEnv, id: string, token: string) => ({ url: `${env.PUBLIC_SITE_URL}/factura/${id}?token=${token}` }),
  setup: (env: FacturacionEnv, id: string, token: string) => ({ url: `${env.PUBLIC_SITE_URL}/cobro-automatico/${id}?token=${token}` }),
  erpInvoice: (env: FacturacionEnv, id: string) => ({ url: `${env.ERP_URL}/facturacion/${id}` }),
  erpAccount: (env: FacturacionEnv, accountId: string) => ({ url: `${env.ERP_URL}/clientes/${accountId}?tab=facturacion` }),
};

/** L1 (pending the lawyer): the authorization text shown on /cobro-automatico, stored with each method by version. */
export const CONSENT_VERSION = "2026-11-P4-v1";
export const CONSENT_TEXT =
  "Autorizo a Vijor Networks, S.A. a cobrar cada mes, con este medio de pago, las facturas de mis servicios contratados. Puedo cambiar o quitar este medio cuando quiera escribiéndoles por WhatsApp.";

/** `/dev/*` gate (CLAUDE.md Phase 3): 403 dev_only unless ENV_NAME is dev|test. */
export function assertDev(env: Pick<FacturacionEnv, "ENV_NAME">): void {
  if (env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") throw fail.forbidden("dev_only");
}

/** §17 M11: writes that issue, charge or dun answer 409 while BILLING_ENABLED=false. */
export function assertBillingEnabled(env: Pick<FacturacionEnv, "BILLING_ENABLED">): void {
  if (!env.BILLING_ENABLED) throw fail.conflict("facturacion_desactivada");
}

/** Normalizes a numeric column ("12.5" | "12.50" | null) to a 2-dp money string. */
export const m = (x: string | null | undefined): string => sumMoney([x ?? "0.00"]);
