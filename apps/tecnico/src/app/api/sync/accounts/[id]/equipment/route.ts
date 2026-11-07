import type { NextResponse } from "next/server";

import { accessToken, apiCall, forward, parseBody } from "@/lib/api";
import { equipmentCreateBody, isId } from "@/lib/ops";
import { invalidId, sessionExpired } from "@/lib/problem";

/** POST /api/sync/accounts/[id]/equipment (CONTRACT §10.3, REQ-12) → mesa `POST /accounts/:id/equipment` (source manual). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const token = await accessToken();
  if (!token) return sessionExpired();
  const { id } = await ctx.params;
  if (!isId(id)) return invalidId();
  const parsed = await parseBody(req, equipmentCreateBody);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  return forward("equipment create", () => apiCall("mesa", `/accounts/${id}/equipment`, { method: "POST", body, accessToken: token }));
}
