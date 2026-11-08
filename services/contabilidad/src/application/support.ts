import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, NotFoundException } from "@nestjs/common";
import type { AuthUser, Database, Tx } from "@vijor/service-kit";

import type * as schema from "../infrastructure/db/index.js";
import type { ContabilidadEnv } from "../infrastructure/env.js";

/**
 * Application helpers of contabilidad that are not in the contract (WORKPACKAGES: "a helper not in the contract goes in
 * the app lane's own files"). No money arithmetic here: sums live in the domain (`money.ts`) or in exact SQL numerics.
 */
export type ContaDb = Database<typeof schema>;
export type ContaTx = Tx<typeof schema>;
/** Either the database or a transaction (both have the query builder). */
export type ContaConn = ContaDb | ContaTx;
export type ContaEnv = ContabilidadEnv;

/** What a handler keeps from the envelope of the event it handles. */
export interface EventMeta {
  eventId: string;
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

export function metaOf(envelope: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { eventId: envelope.id, correlationId: envelope.correlationId, causationId: envelope.id, occurredAt: envelope.occurredAt };
}

/** The actor recorded on writes (`created_by`, `closed_by`…). */
export interface Actor {
  sub: string;
  name?: string | undefined;
}
export const SYSTEM_ACTOR: Actor = { sub: "system", name: "Sistema" };
export function actorOf(user: AuthUser | undefined): Actor {
  return user ? { sub: user.sub, name: user.name } : SYSTEM_ACTOR;
}

export type ErrorCode =
  | "codigo_existe"
  | "cuenta_usada"
  | "cuenta_asignada"
  | "cuenta_inactiva"
  | "ya_revertido"
  | "es_reverso"
  | "sin_periodo_abierto"
  | "no_pendiente"
  | "periodo_en_curso"
  | "documentos_pendientes"
  | "datos_en_camino"
  | "ya_cerrado"
  | "ya_abierto"
  | "solo_desarrollo"
  | "periodo_invalido"
  | "motivo_requerido"
  | "dev_only"
  | "no_encontrado"
  | "rol_sin_cuenta"
  | "rango_invalido"
  | "datos_invalidos"
  | "error_interno";

/** CONTRACT §5.1 Spanish messages (verbatim); the last four are extra labels in the same tone (listed in the report). */
export const MESSAGES: Readonly<Record<ErrorCode, string>> = {
  codigo_existe: "Ya existe una cuenta con ese código.",
  cuenta_usada: "Esa cuenta ya tiene movimientos: no puedes cambiar su código ni su tipo.",
  cuenta_asignada: "Esa cuenta está asignada a un concepto. Asigna otra cuenta antes de desactivarla.",
  cuenta_inactiva: "Esa cuenta está desactivada.",
  ya_revertido: "Ese asiento ya fue revertido.",
  es_reverso: "Un asiento de reverso no se puede revertir.",
  sin_periodo_abierto: "No hay un período abierto para registrar el reverso.",
  no_pendiente: "Ese documento ya no está pendiente.",
  periodo_en_curso: "Ese mes todavía no termina.",
  documentos_pendientes: "Hay documentos de ese mes sin asiento. Resuélvelos antes de cerrar.",
  datos_en_camino: "Todavía están llegando movimientos de facturación. Intenta de nuevo en un minuto.",
  ya_cerrado: "Ese período ya está cerrado.",
  ya_abierto: "Ese período ya está abierto.",
  solo_desarrollo: "Solo disponible en desarrollo.",
  periodo_invalido: "El período debe tener el formato AAAA-MM.",
  motivo_requerido: "Escribe un motivo de al menos 10 caracteres.",
  dev_only: "Solo disponible en desarrollo.",
  no_encontrado: "No encontramos ese registro.",
  rol_sin_cuenta: "Hay conceptos sin cuenta. Asígnales una cuenta antes de volver a contabilizar.",
  rango_invalido: "El mes «Desde» no puede ser posterior al mes «Hasta».",
  datos_invalidos: "Revisa los datos enviados.",
  error_interno: "No pudimos armar este reporte porque los movimientos no cuadran. Avisa al equipo técnico.",
};

export function problem(code: ErrorCode, message?: string, path = ""): { message: string; code: string; errors: { path: string; code: string; message: string }[] } {
  const text = message ?? MESSAGES[code];
  return { message: text, code, errors: [{ path, code, message: text }] };
}

export const fail = {
  badRequest: (code: ErrorCode, message?: string) => new BadRequestException(problem(code, message)),
  forbidden: (code: ErrorCode, message?: string) => new ForbiddenException(problem(code, message)),
  notFound: (message?: string) => new NotFoundException(problem("no_encontrado", message)),
  conflict: (code: ErrorCode, message?: string) => new ConflictException(problem(code, message)),
  /** A defect (e.g. `ReportInvariantError`): 500 with a problem body; the cause is logged by the caller, never sent. */
  internal: (code: ErrorCode = "error_interno", message?: string) => new InternalServerErrorException(problem(code, message)),
};

/** `/dev/*` gate: 403 dev_only unless ENV_NAME is dev|test. */
export function assertDev(env: Pick<ContaEnv, "ENV_NAME">): void {
  if (env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") throw fail.forbidden("dev_only");
}

export const iso = (x: Date | null | undefined): string | null => (x ? x.toISOString() : null);

const PG_UNIQUE_VIOLATION = "23505";
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

/** Texts stored in `error_detail` and sent in `asiento.pendiente.detail` (1–300 characters). */
export function clip(text: string, max = 300): string {
  const t = text.trim() === "" ? "Sin detalle" : text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The period param of a route: 400 `periodo_invalido` otherwise. */
export function periodParam(value: string): string {
  if (!PERIOD_RE.test(value)) throw fail.badRequest("periodo_invalido");
  return value;
}

/** Account rows of a `kind` that sort `sí`/`no` in exports. */
export const yesNo = (b: boolean): string => (b ? "sí" : "no");
