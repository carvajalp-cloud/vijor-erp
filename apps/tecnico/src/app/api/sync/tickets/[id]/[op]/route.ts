import type { NextResponse } from "next/server";

import { accessToken, apiCall, forward, parseBody } from "@/lib/api";
import { isId, isTicketOp, ticketOps, ticketUpstream } from "@/lib/ops";
import { invalidId, sessionExpired, unknownRoute } from "@/lib/problem";

/**
 * POST /api/sync/tickets/[id]/[op], `op` ∈ status | resolve | notes (CONTRACT §10.3) → mesa `POST /tickets/:id/status`,
 * `/tickets/:id/resolve` or `/tickets/:id/events {kind: "nota"}` with the session token.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string; op: string }> }): Promise<NextResponse> {
  const token = await accessToken();
  if (!token) return sessionExpired();
  const { id, op } = await ctx.params;
  if (!isId(id)) return invalidId();
  if (!isTicketOp(op)) return unknownRoute();
  const parsed = await parseBody<Record<string, unknown>>(req, ticketOps[op]);
  if (!parsed.ok) return parsed.response;
  const upstream = ticketUpstream(id, op, parsed.data);
  return forward(`ticket ${op}`, () => apiCall("mesa", upstream.path, { method: "POST", body: upstream.body, accessToken: token }));
}
