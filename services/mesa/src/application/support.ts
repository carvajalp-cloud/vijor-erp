import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type { AuthUser, Database } from "@vijor/service-kit";
import { sql } from "drizzle-orm";

import type * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";

export type MesaDb = Database<typeof schema>;

/** What a handler keeps from the envelope of the event it handles (C3; service-local, not exported by @vijor/events). */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

/** `causationId` is the id of the event being handled. */
export function metaOf(envelope: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { correlationId: envelope.correlationId, causationId: envelope.id, occurredAt: envelope.occurredAt };
}

/** Machine codes of CONTRACT §4.0 (+ `not_found` for a plain missing row). */
export type ErrorCode =
  | "already_done"
  | "checkin_required"
  | "dependency_pending"
  | "visit_closed"
  | "ticket_closed"
  | "invalid_transition"
  | "idempotency_key_reused"
  | "no_customer_channel"
  | "sin_cupo"
  | "slot_not_free"
  | "fuera_de_cobertura"
  | "sin_contrato_activo"
  | "sin_cuenta"
  | "account_not_synced"
  | "duplicate_serial"
  | "email_taken"
  | "holiday_exists"
  | "site_not_in_account"
  | "technician_unknown"
  | "account_unknown"
  | "not_your_visit"
  | "not_technician"
  | "form_not_ready"
  | "forbidden_field"
  | "dev_only"
  | "payload_too_large"
  | "unsupported_media_type"
  | "storage_unavailable"
  | "not_found"
  // A1 (§5.9)
  | "security_exists"
  | "security_unknown"
  | "security_open"
  | "security_closed"
  | "use_security_endpoint"
  | "known_at_invalid"
  // A2 customer claims
  | "claim_unknown"
  | "claim_not_open"
  | "claim_channel"
  | "claim_answer_required"
  | "received_at_invalid";

/** Spanish of Panamá, "tú" (C4). */
const MESSAGES: Readonly<Record<ErrorCode, string>> = {
  already_done: "Esa acción ya estaba registrada",
  checkin_required: "Primero marca la llegada a la visita",
  dependency_pending: "Falta sincronizar un dato anterior; inténtalo de nuevo en un momento",
  visit_closed: "La visita ya está cerrada para esa acción",
  ticket_closed: "El ticket no está abierto para esa acción",
  invalid_transition: "Ese cambio de estado no está permitido",
  idempotency_key_reused: "Ese identificador de operación ya se usó para otra acción",
  no_customer_channel: "El ticket no tiene un WhatsApp del cliente para responder",
  sin_cupo: "No hay horarios libres para la visita",
  slot_not_free: "Ese horario no está libre para una visita",
  fuera_de_cobertura: "Esa sede no tiene cobertura de visitas en sitio",
  sin_contrato_activo: "La cuenta no tiene un contrato activo",
  sin_cuenta: "El ticket no tiene cliente: asígnale una cuenta antes de agendar la visita",
  account_not_synced: "La cuenta aún no llegó a la mesa de ayuda",
  duplicate_serial: "Ese número de serie ya está registrado en la cuenta",
  email_taken: "Ese correo ya pertenece a otro técnico",
  holiday_exists: "Ese feriado ya está registrado",
  site_not_in_account: "La sede no pertenece a la cuenta",
  technician_unknown: "No encontramos ese técnico",
  account_unknown: "No encontramos esa cuenta",
  not_your_visit: "Esa visita está asignada a otro técnico",
  not_technician: "Tu usuario no está registrado como técnico",
  form_not_ready: "El formulario de atención todavía no está listo",
  forbidden_field: "No tienes permiso para cambiar ese dato",
  dev_only: "solo en desarrollo",
  payload_too_large: "foto demasiado grande",
  unsupported_media_type: "Formato de foto no admitido: usa JPG, PNG o WebP",
  storage_unavailable: "El almacenamiento de fotos no está disponible; se reintentará",
  not_found: "No encontramos ese registro",
  security_exists: "Este ticket ya tiene un incidente de seguridad confirmado",
  security_unknown: "Este ticket no tiene un incidente de seguridad confirmado",
  security_open: "El seguimiento del incidente de seguridad sigue abierto: regístralo como cerrado primero",
  security_closed: "El seguimiento del incidente de seguridad ya está cerrado",
  use_security_endpoint: "Para marcar un incidente de seguridad usa «Confirmar incidente de seguridad»",
  known_at_invalid: "La fecha no puede ser futura ni más de 30 días anterior a la apertura del ticket",
  claim_unknown: "Este ticket no está registrado como reclamo",
  claim_not_open: "El reclamo ya no está abierto para esa acción",
  claim_channel: "Solo un mensaje del cliente (WhatsApp, correo, portal o registro manual) puede ser un reclamo",
  claim_answer_required: "Escribe la respuesta enviada al cliente o pega el enlace del documento",
  received_at_invalid: "La fecha de recepción no puede ser futura ni anterior a la apertura del ticket",
};

export interface ProblemBody {
  message: string;
  errors: { path: string; code: string; message: string }[];
}

/** C4 body: a machine code and a Spanish message, kept by the kit's `toProblem` as `errors`. */
export function problem(code: ErrorCode, message?: string, path = ""): ProblemBody {
  const text = message ?? MESSAGES[code];
  return { message: text, errors: [{ path, code, message: text }] };
}

export const fail = {
  badRequest: (code: ErrorCode, message?: string) => new BadRequestException(problem(code, message)),
  forbidden: (code: ErrorCode, message?: string) => new ForbiddenException(problem(code, message)),
  notFound: (code: ErrorCode, message?: string) => new NotFoundException(problem(code, message)),
  conflict: (code: ErrorCode, message?: string) => new ConflictException(problem(code, message)),
  tooLarge: (message?: string) => new PayloadTooLargeException(problem("payload_too_large", message)),
  unsupported: (message?: string) => new UnsupportedMediaTypeException(problem("unsupported_media_type", message)),
  unavailable: (message?: string) => new ServiceUnavailableException(problem("storage_unavailable", message)),
};

const PG_UNIQUE_VIOLATION = "23505";

/** A Postgres unique violation, raw (`pg`) or wrapped by Drizzle (`cause`). */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** The envelope actor of a request. */
export function actorOf(user: AuthUser | undefined): { kind: "user"; id: string } | { kind: "system" } {
  return user ? { kind: "user", id: user.sub } : { kind: "system" };
}

/** Name shown in the timeline for a staff action. */
export function staffName(user: AuthUser | undefined): string {
  return user?.name ?? user?.email ?? (user ? "Equipo Vijor" : "Sistema");
}

/** admin or coordinador: act on any ticket or visit. */
export function isDesk(user: AuthUser | undefined): boolean {
  return !!user && (user.roles.includes("admin") || user.roles.includes("coordinador"));
}

/** C13 namespaces of mesa. */
export const LOCK_TICKET_REF = 7301;
export const LOCK_EQUIPMENT = 7302;
export const LOCK_PREVENTIVE = 7303;

/** `pg_advisory_xact_lock(<ns>, hashtext(<key>))` (C13): held until the transaction ends. */
export async function xactLock(tx: MesaTx, ns: number, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${sql.raw(String(Math.trunc(ns)))}, hashtext(${key}))`);
}

/** `at` but never after `now` (inbound timestamps of other services). */
export function notAfter(at: Date, now: Date): Date {
  return at.getTime() > now.getTime() ? now : at;
}
