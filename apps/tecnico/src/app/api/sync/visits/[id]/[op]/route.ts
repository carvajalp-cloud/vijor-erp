import type { NextResponse } from "next/server";

import { accessToken, apiCall, forward, parseBody } from "@/lib/api";
import { isId, isVisitOp, visitOps } from "@/lib/ops";
import { invalidId, sessionExpired, unknownRoute } from "@/lib/problem";

/**
 * POST /api/sync/visits/[id]/[op], `op` ∈ checkin | checkout | no-show | notes (CONTRACT §10.3) → mesa
 * `POST /visits/:id/<op>` with the session token. The body was queued on the device with `clientEventId`, `at` and,
 * per attempt, `sentAt`; the op's schema drops what mesa's strict DTO does not take.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string; op: string }> }): Promise<NextResponse> {
  const token = await accessToken();
  if (!token) return sessionExpired();
  const { id, op } = await ctx.params;
  if (!isId(id)) return invalidId();
  if (!isVisitOp(op)) return unknownRoute();
  const parsed = await parseBody<Record<string, unknown>>(req, visitOps[op]);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  return forward(`visit ${op}`, () => apiCall("mesa", `/visits/${id}/${op}`, { method: "POST", body, accessToken: token }));
}
