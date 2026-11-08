import type { NextResponse } from "next/server";
import { z } from "zod";

import { call, fromError, parseBody, relay, requireIdentity } from "@/lib/api";
import { notFoundProblem } from "@/lib/problem";
import { isUuid, messageBody } from "@/lib/schemas";

/** POST /api/tickets/[id]/mensajes (F2) → mesa `POST /portal/tickets/:id/messages`; 409 `ticket_closed` relayed. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const messageView = z.object({ id: z.string(), kind: z.literal("mensaje"), direction: z.literal("in"), authorName: z.string().nullable(), body: z.string(), at: z.string() });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFoundProblem();
  const parsed = await parseBody(req, messageBody);
  if (!parsed.ok) return parsed.response;
  try {
    return relay(await call("mesa", `/portal/tickets/${id}/messages`, { method: "POST", body: parsed.data, schema: messageView, identity: who.id }));
  } catch (err) {
    return fromError(err, "ticket reply");
  }
}
