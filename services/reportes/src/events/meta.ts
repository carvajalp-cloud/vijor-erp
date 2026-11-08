import type { HandlerContext } from "@vijor/service-kit";

import { type EventMeta, type RepTx, metaOf } from "../application/support.js";

/** The handler's transaction typed with reportes' schema, and the envelope facts it keeps. */
export function ctxOf(envelope: { id: string; correlationId: string; occurredAt: string }, ctx: HandlerContext): { tx: RepTx; meta: EventMeta } {
  return { tx: ctx.tx as unknown as RepTx, meta: metaOf(envelope) };
}
