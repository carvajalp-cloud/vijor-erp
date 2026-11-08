import { randomBytes } from "node:crypto";

import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Database, Tx } from "@vijor/service-kit";

import type * as schema from "../infrastructure/db/index.js";
import type { MercadeoEnv } from "../infrastructure/env.js";

/**
 * Application helpers of mercadeo that are not in the contract (WORKPACKAGES: "a helper not in the contract goes in
 * the app lane's own files"). No money arithmetic here: sums live in the domain (`money.ts`).
 */
export type MerDb = Database<typeof schema>;
export type MerTx = Tx<typeof schema>;
export type MerEnv = MercadeoEnv;

/** What a handler keeps from the envelope of the event it handles (`actorKind` decides `initiated_by_contact`, D16). */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
  actorKind?: "user" | "system" | "webhook" | undefined;
}

export function metaOf(envelope: { id: string; correlationId: string; occurredAt: string; actor?: { kind: "user" | "system" | "webhook" } | undefined }): EventMeta {
  return { correlationId: envelope.correlationId, causationId: envelope.id, occurredAt: envelope.occurredAt, actorKind: envelope.actor?.kind };
}

export type ErrorCode =
  | "dev_only"
  | "no_encontrado"
  | "codigo_existe"
  | "campana_no_editable"
  | "marcador_desconocido"
  | "sin_mensaje"
  | "no_aprobada"
  | "mercadeo_desactivado"
  | "ya_terminada"
  | "evidencia_requerida"
  | "plantilla_requerida"
  | "no_activa"
  | "solo_desarrollo"
  | "canal_no_incluido"
  | "asunto_requerido"
  | "mensaje_largo"
  | "direccion_invalida";

/** CONTRACT §5.2 texts; the last three are extra labels in the same tone (listed in the report). */
export const MESSAGES: Readonly<Record<ErrorCode, string>> = {
  dev_only: "Solo disponible en desarrollo.",
  no_encontrado: "No encontramos ese registro.",
  codigo_existe: "Ya existe una campaña con ese código.",
  campana_no_editable: "La campaña ya fue aprobada: no se puede cambiar.",
  marcador_desconocido: "Solo puedes usar {{nombre}} y {{empresa}} en el texto.",
  sin_mensaje: "Falta el mensaje de uno de los canales.",
  no_aprobada: "Un administrador debe aprobar la campaña antes de programarla.",
  mercadeo_desactivado: "Los envíos de mercadeo están desactivados en este ambiente.",
  ya_terminada: "La campaña ya terminó.",
  evidencia_requerida: "Escribe cómo y cuándo la persona aceptó recibir mensajes.",
  plantilla_requerida: "Para enviar por WhatsApp en este ambiente, el mensaje necesita una plantilla aprobada por Meta.",
  no_activa: "Esa inscripción ya no está activa.",
  solo_desarrollo: "Solo disponible en desarrollo.",
  canal_no_incluido: "La campaña no usa ese canal.",
  asunto_requerido: "El correo necesita un asunto.",
  mensaje_largo: "El mensaje queda demasiado largo con el pie de baja. Acórtalo.",
  direccion_invalida: "Esa dirección no es válida.",
};

export function problem(code: ErrorCode, message?: string, path = ""): { message: string; code: ErrorCode; errors: { path: string; code: string; message: string }[] } {
  const text = message ?? MESSAGES[code];
  return { message: text, code, errors: [{ path, code, message: text }] };
}

export const fail = {
  badRequest: (code: ErrorCode, message?: string) => new BadRequestException(problem(code, message)),
  forbidden: (code: ErrorCode, message?: string) => new ForbiddenException(problem(code, message)),
  notFound: (message?: string) => new NotFoundException(problem("no_encontrado", message)),
  conflict: (code: ErrorCode, message?: string) => new ConflictException(problem(code, message)),
};

/** Spanish 404 texts. */
export const NOT_FOUND = {
  lead: "No encontramos ese lead.",
  campaign: "No encontramos esa campaña.",
  sequence: "No encontramos esa secuencia.",
  enrollment: "No encontramos esa inscripción.",
  contactPoint: "No encontramos ese contacto.",
  token: "Este enlace no es válido o ya venció.",
} as const;

/** `/dev/*` gate: 403 dev_only unless ENV_NAME is dev|test. */
export function assertDev(env: Pick<MerEnv, "ENV_NAME">): void {
  if (env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") throw fail.forbidden("dev_only");
}

/** A dev-only `at` on a staff route (preview): 400 solo_desarrollo outside dev|test. */
export function assertDevAt(env: Pick<MerEnv, "ENV_NAME">, at: string | undefined): void {
  if (at !== undefined && env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") throw fail.badRequest("solo_desarrollo");
}

export const iso = (x: Date | null | undefined): string | null => (x ? x.toISOString() : null);
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/** D25: the public preferences token, 48 hex characters (24 random bytes). */
export function newToken(): string {
  return randomBytes(24).toString("hex");
}
export const TOKEN_RE = /^[0-9a-f]{48}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * WhatsApp address = digits (E.164 without +), like notificaciones `waId`: a Panamá number typed without the country
 * code (7 or 8 digits) gets "507". Null when nothing usable remains.
 */
export function waAddress(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  const full = d.length === 7 || d.length === 8 ? `507${d}` : d.startsWith("00") ? d.slice(2) : d;
  return full.length >= 8 && full.length <= 15 ? full : null;
}

/** E-mail address = trimmed lower case; null when it is not an address. */
export function emailAddress(email: string | null | undefined): string | null {
  const e = (email ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

const PG_UNIQUE_VIOLATION = "23505";
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

/** Errors stored on a send row are clipped to 300 characters. */
export function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const t = msg.trim() === "" ? "error desconocido" : msg.trim();
  return t.slice(0, 300);
}

/** A CSV cell: text (formula-guarded) or an already-formatted number written raw. */
export type CsvCell = string | number | null | undefined | { n: string };

function csvCell(c: CsvCell): string {
  if (c === null || c === undefined) return "";
  if (typeof c === "number") return String(c);
  if (typeof c === "object") return c.n;
  let s = c;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * CSV for Excel in Panamá (CONTRACT §10 rules, same as contabilidad's `csv.ts`): BOM, comma separator, CRLF line ends
 * and a trailing CRLF; cells with `,` `"` CR LF quoted; text starting with `= + - @` tab or CR gets a leading `'`.
 */
const BOM = String.fromCharCode(0xfeff);

export function toCsv(header: string[], rows: CsvCell[][]): string {
  const lines = [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  return `${BOM}${lines.join("\r\n")}\r\n`;
}
