import type { NextResponse } from "next/server";

import { M365_BAJA_TIMEOUT_MS, call, fromError, parseBody, relay, requireIdentity } from "@/lib/api";
import { notFoundProblem } from "@/lib/problem";
import { bajaBody, isUuid, m365ChangeResultSchema } from "@/lib/schemas";

/** POST /api/microsoft-365/usuarios/[id]/baja (F4.4) → clientes `POST /portal/m365/users/:id/disable`, up to 45 s (§19 B5). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFoundProblem();
  const parsed = await parseBody(req, bajaBody);
  if (!parsed.ok) return parsed.response;
  try {
    return relay(await call("clientes", `/portal/m365/users/${id}/disable`, { method: "POST", body: parsed.data, schema: m365ChangeResultSchema, identity: who.id, timeoutMs: M365_BAJA_TIMEOUT_MS }));
  } catch (err) {
    return fromError(err, "m365 baja");
  }
}
