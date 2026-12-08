import { sql } from "drizzle-orm";

import { formatNumber } from "../domain/contract.js";
import { formatProposalNumber } from "../domain/proposal.js";
import { formatServiceProposalNumber } from "../domain/serviceProposal.js";
import * as schema from "../infrastructure/db/index.js";

import type { VentasTx } from "./catalog-rm.service.js";

/** Next COT/CON/PRO/PS number for the year; the upsert on the counter row serialises concurrent callers. */
export async function nextNumber(tx: VentasTx, kind: "COT" | "CON" | "PRO" | "PS", now = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const [row] = await tx
    .insert(schema.counters)
    .values({ kind, year, value: 1 })
    .onConflictDoUpdate({ target: [schema.counters.kind, schema.counters.year], set: { value: sql`${schema.counters.value} + 1` } })
    .returning({ value: schema.counters.value });
  if (kind === "PS") return formatServiceProposalNumber(year, row!.value);
  return kind === "PRO" ? formatProposalNumber(year, row!.value) : formatNumber(kind, year, row!.value);
}
