import type { Database, Tx } from "@vijor/service-kit";

import type * as schema from "../infrastructure/db/index.js";

/** The integraciones database and the transaction handle every use case takes first. */
export type IntegracionesDb = Database<typeof schema>;
export type IntegracionesTx = Tx<typeof schema>;
export type Reader = IntegracionesDb | IntegracionesTx;

/** Envelope facts a consumer hands to its use case (correlation, causation, order guard). */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

export function eventMeta(e: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { correlationId: e.correlationId, causationId: e.id, occurredAt: e.occurredAt };
}

/** A machine code and a Spanish message, kept by the kit's `toProblem` as `errors`. */
export function problem(code: string, message: string, path = ""): { message: string; errors: { path: string; code: string; message: string }[] } {
  return { message, errors: [{ path, code, message }] };
}

const PG_UNIQUE_VIOLATION = "23505";

/** A Postgres unique violation, raw (`pg`) or wrapped by Drizzle (`cause`). */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

/** What a webhook delivery ends as after `apply` (CONTRACT §3.1). */
export interface ApplyOutcome {
  status: "procesado" | "pendiente" | "descartado";
  outcome: string;
}

/** Facts of the delivery being applied, handed to every handler. */
export interface DeliveryContext {
  deliveryId: string;
  simulated: boolean;
  now: Date;
}

export const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
