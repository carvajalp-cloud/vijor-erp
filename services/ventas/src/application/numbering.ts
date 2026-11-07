import { sql } from "drizzle-orm";

import { formatNumber } from "../domain/contract.js";
import * as schema from "../infrastructure/db/index.js";

import type { VentasTx } from "./catalog-rm.service.js";

/** Next COT/CON number for the year; the upsert on the counter row serialises concurrent callers. */
export async function nextNumber(tx: VentasTx, kind: "COT" | "CON", now = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const [row] = await tx
    .insert(schema.counters)
    .values({ kind, year, value: 1 })
    .onConflictDoUpdate({ target: [schema.counters.kind, schema.counters.year], set: { value: sql`${schema.counters.value} + 1` } })
    .returning({ value: schema.counters.value });
  return formatNumber(kind, year, row!.value);
}
