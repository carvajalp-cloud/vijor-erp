import { eq } from "drizzle-orm";

import type { TicketEventKind } from "../domain/ticket.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";

export type TicketEventRow = typeof schema.ticketEvents.$inferSelect;

export interface NewTicketEvent {
  kind: TicketEventKind;
  direction?: "in" | "out" | "internal" | undefined;
  body?: string | null | undefined;
  data?: Record<string, unknown> | undefined;
  authorKind?: "cliente" | "staff" | "sistema" | undefined;
  authorId?: string | null | undefined;
  authorName?: string | null | undefined;
  /** wa:<messageId> | pwa:<clientEventId> | sla:… | backup:… | watch:… (C5). */
  dedupeKey?: string | null | undefined;
  at?: Date | undefined;
}

/** Inserts one timeline row (the business audit trail of a ticket); null when its dedupe key was already recorded. */
export async function insertTicketEvent(tx: MesaTx, ticketId: string, e: NewTicketEvent, now: Date): Promise<TicketEventRow | null> {
  const values = {
    ticketId,
    kind: e.kind,
    direction: e.direction ?? ("internal" as const),
    body: e.body ?? null,
    data: e.data ?? {},
    authorKind: e.authorKind ?? ("sistema" as const),
    authorId: e.authorId ?? null,
    authorName: e.authorName ?? null,
    dedupeKey: e.dedupeKey ?? null,
    at: e.at ?? now,
    createdAt: now,
    updatedAt: now,
  };
  const rows = e.dedupeKey
    ? await tx.insert(schema.ticketEvents).values(values).onConflictDoNothing({ target: schema.ticketEvents.dedupeKey }).returning()
    : await tx.insert(schema.ticketEvents).values(values).returning();
  return rows[0] ?? null;
}

/** Was a timeline row with this dedupe key already written? */
export async function hasTicketEvent(tx: MesaTx, dedupeKey: string): Promise<boolean> {
  const rows = await tx.select({ id: schema.ticketEvents.id }).from(schema.ticketEvents).where(eq(schema.ticketEvents.dedupeKey, dedupeKey)).limit(1);
  return rows.length > 0;
}
