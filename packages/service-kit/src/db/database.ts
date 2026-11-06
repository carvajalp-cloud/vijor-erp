import { type ExtractTablesWithRelations, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase, type NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgTransaction } from "drizzle-orm/pg-core";
import pg from "pg";

import type { Logger } from "../logger.js";

export type Database<TSchema extends Record<string, unknown> = Record<string, unknown>> = NodePgDatabase<TSchema>;
/** The transaction handle handlers receive. Same API as the database. */
export type Tx<TSchema extends Record<string, unknown> = Record<string, unknown>> = PgTransaction<
  NodePgQueryResultHKT,
  TSchema,
  ExtractTablesWithRelations<TSchema>
>;
/** What the outbox needs from a transaction (or a database) — any schema. */
export type Writable = Pick<Database, "insert">;

export interface DatabaseHandle<TSchema extends Record<string, unknown>> {
  pool: pg.Pool;
  db: Database<TSchema>;
}

export function createDatabase<TSchema extends Record<string, unknown>>(
  url: string,
  schema: TSchema,
  opts: { max?: number } = {},
): DatabaseHandle<TSchema> {
  const pool = new pg.Pool({ connectionString: url, max: opts.max ?? 8, idleTimeoutMillis: 30_000 });
  const db = drizzle(pool, { schema });
  return { pool, db };
}

/** One service, one database: a single advisory lock serialises migrations across replicas. */
const MIGRATION_LOCK = 727_001;

export async function runMigrations<TSchema extends Record<string, unknown>>(
  handle: DatabaseHandle<TSchema>,
  migrationsFolder: string,
  log: Logger,
): Promise<void> {
  const client = await handle.pool.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
    const scoped = drizzle(client);
    await migrate(scoped, { migrationsFolder });
    log.info({ migrationsFolder }, "database migrations applied");
  } finally {
    await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => undefined);
    client.release();
  }
}

export async function pingDatabase(db: Database): Promise<boolean> {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}
