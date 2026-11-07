import type { HandlerContext } from "@vijor/service-kit";

import { type EventMeta, type FactTx, metaOf } from "../application/support.js";

/** The handler's transaction typed with facturacion's schema, and the envelope facts it keeps (C3). */
export function ctxOf(envelope: { id: string; correlationId: string; occurredAt: string }, ctx: HandlerContext): { tx: FactTx; meta: EventMeta } {
  return { tx: ctx.tx as unknown as FactTx, meta: metaOf(envelope) };
}
