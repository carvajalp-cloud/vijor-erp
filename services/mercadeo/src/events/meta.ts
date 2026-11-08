import type { HandlerContext } from "@vijor/service-kit";

import { type EventMeta, type MerTx, metaOf } from "../application/support.js";

/** The handler's transaction typed with mercadeo's schema, and the envelope facts it keeps (incl. `actor.kind`, D16). */
export function ctxOf(
  envelope: { id: string; correlationId: string; occurredAt: string; actor?: { kind: "user" | "system" | "webhook" } | undefined },
  ctx: HandlerContext,
): { tx: MerTx; meta: EventMeta } {
  return { tx: ctx.tx as unknown as MerTx, meta: metaOf(envelope) };
}
