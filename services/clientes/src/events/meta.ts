import type { EventMeta } from "../application/accounts.service.js";

/** C3: the envelope facts a use case needs to chain the events it emits to the one that caused them. */
export function eventMeta(e: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { correlationId: e.correlationId, causationId: e.id, occurredAt: e.occurredAt };
}
