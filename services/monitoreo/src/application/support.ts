import type { Database, Tx } from "@vijor/service-kit";

import type * as schema from "../infrastructure/db/index.js";

/** The monitoreo database and the transaction handle every use case takes first (CONTRACT C1). */
export type MonitoreoDb = Database<typeof schema>;
export type MonitoreoTx = Tx<typeof schema>;

/** Envelope facts a consumer hands to its use case (CONTRACT C3). */
export interface EventMeta {
  correlationId: string;
  causationId: string;
  occurredAt: string;
}

/** C4 body: a machine code and a Spanish message, kept by the kit's `toProblem` as `errors`. */
export function problem(
  code: string,
  message: string,
  path = "",
): { message: string; errors: { path: string; code: string; message: string }[] } {
  return { message, errors: [{ path, code, message }] };
}

const PG_UNIQUE_VIOLATION = "23505";

/** A Postgres unique violation, raw (`pg`) or wrapped by Drizzle (`cause`). */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

/** What the session advisory locks (C13) need from `PG_POOL`: monitoreo has no direct `pg` dependency. */
export interface PgClientLike {
  query(text: string): Promise<{ rows: Record<string, unknown>[] }>;
  release(destroy?: boolean): void;
}
export interface PgPoolLike {
  connect(): Promise<PgClientLike>;
}

/**
 * Runs `work` while holding the session try-lock `(ns, 1)` on a dedicated pool client (C13: 7320 probe pass,
 * 7321 backup check). Returns `{ locked: false }` when another runner holds it. The lock is released in `finally`;
 * a client whose unlock failed is destroyed so the lock never lingers on a pooled connection.
 */
export async function withSessionLock<T>(
  pool: PgPoolLike,
  ns: number,
  work: () => Promise<T>,
): Promise<{ locked: true; value: T } | { locked: false }> {
  const client = await pool.connect();
  let locked = false;
  let destroy = false;
  try {
    const r = await client.query(`select pg_try_advisory_lock(${ns}, 1) as ok`);
    locked = r.rows[0]?.["ok"] === true;
    if (!locked) return { locked: false };
    return { locked: true, value: await work() };
  } finally {
    if (locked) {
      await client.query(`select pg_advisory_unlock(${ns}, 1)`).catch(() => {
        destroy = true;
      });
    }
    client.release(destroy);
  }
}
