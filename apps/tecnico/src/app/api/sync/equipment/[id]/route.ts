import type { NextResponse } from "next/server";

import { accessToken, apiCall, forward, parseBody } from "@/lib/api";
import { equipmentPatchBody, isId } from "@/lib/ops";
import { invalidId, sessionExpired } from "@/lib/problem";

/** PATCH /api/sync/equipment/[id] (CONTRACT §10.3) → mesa `PATCH /equipment/:id` ("Editar", and "Retirar" = `{status: "retirado"}`). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const token = await accessToken();
  if (!token) return sessionExpired();
  const { id } = await ctx.params;
  if (!isId(id)) return invalidId();
  const parsed = await parseBody(req, equipmentPatchBody);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  return forward("equipment update", () => apiCall("mesa", `/equipment/${id}`, { method: "PATCH", body, accessToken: token }));
}
