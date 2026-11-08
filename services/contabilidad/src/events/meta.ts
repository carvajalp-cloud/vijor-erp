import type { HandlerContext } from "@vijor/service-kit";

import { type ContaTx, type EventMeta, metaOf } from "../application/support.js";

/** The handler's transaction typed with contabilidad's schema, and the envelope facts it keeps. */
export function ctxOf(envelope: { id: string; correlationId: string; occurredAt: string }, ctx: HandlerContext): { tx: ContaTx; meta: EventMeta } {
  return { tx: ctx.tx as unknown as ContaTx, meta: metaOf(envelope) };
}
