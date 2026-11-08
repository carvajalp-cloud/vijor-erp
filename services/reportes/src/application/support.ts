import { randomBytes, timingSafeEqual } from "node:crypto";

import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Database, Tx } from "@vijor/service-kit";

import { fromPanama } from "../domain/time.js";
import type * as schema from "../infrastructure/db/index.js";
import type { ReportesEnv } from "../infrastructure/env.js";

/**
 * Application helpers of reportes that are not in the contract (WORKPACKAGES: "a helper not in the contract goes in
 * the app lane's own files"). No money arithmetic here: sums live in the domain (`money.ts`).
 */
export type RepDb = Database<typeof schema>;
export type RepTx = Tx<typeof schema>;
export type RepEnv = ReportesEnv;

/** What a handler keeps from the envelope of the event it handles. */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

export function metaOf(envelope: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { correlationId: envelope.correlationId, causationId: envelope.id, occurredAt: envelope.occurredAt };
}

export type ErrorCode = "dev_only" | "no_encontrado" | "uno_de_los_dos" | "desactivado";

const MESSAGES: Readonly<Record<ErrorCode, string>> = {
  dev_only: "Solo disponible en desarrollo.",
  no_encontrado: "No encontramos ese registro.",
  uno_de_los_dos: "Indica una cuenta o un prefijo, solo uno de los dos.",
  desactivado: "Los reportes automáticos están desactivados en este ambiente.",
};

export function problem(code: ErrorCode, message?: string, path = ""): { message: string; errors: { path: string; code: string; message: string }[] } {
  const text = message ?? MESSAGES[code];
  return { message: text, errors: [{ path, code, message: text }] };
}

export const fail = {
  badRequest: (code: ErrorCode, message?: string) => new BadRequestException(problem(code, message)),
  forbidden: (code: ErrorCode, message?: string) => new ForbiddenException(problem(code, message)),
  notFound: (message?: string) => new NotFoundException(problem("no_encontrado", message)),
  conflict: (code: ErrorCode, message?: string) => new ConflictException(problem(code, message)),
};

/** Spanish 404 texts of CONTRACT §5.5. */
export const NOT_FOUND = {
  report: "No encontramos este reporte.",
  account: "No encontramos esa cuenta.",
} as const;

/** `/dev/*` gate: 403 dev_only unless ENV_NAME is dev|test. */
export function assertDev(env: Pick<RepEnv, "ENV_NAME">): void {
  if (env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") throw fail.forbidden("dev_only");
}

export const iso = (x: Date | null | undefined): string | null => (x ? x.toISOString() : null);
export const MINUTE = 60_000;
export const DAY = 86_400_000;

/** A download-link token: 48 hex characters (24 random bytes). */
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

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for an event amount of zero ("0.00", "-0.00"); a string check of the event format, no arithmetic. */
export function isZeroAmount(amount: string): boolean {
  return /^-?0+\.00$/.test(amount);
}

/** UTC instant of 00:00 Panamá of a `YYYY-MM-DD` date given by a person (filters), through the domain's time.ts. */
export function panamaMidnight(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return fromPanama(y ?? 1970, m ?? 1, d ?? 1);
}

const PG_UNIQUE_VIOLATION = "23505";
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

/** Errors stored on a report row and sent in `reporte_mensual.fallido` are clipped to 500 characters. */
export function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const t = msg.trim() === "" ? "error desconocido" : msg.trim();
  return t.slice(0, 500);
}
