import type { NextResponse } from "next/server";

import { M365_ALTA_TIMEOUT_MS, call, fromError, parseBody, relay, requireIdentity } from "@/lib/api";
import { altaBody, m365ChangeResultSchema } from "@/lib/schemas";

/**
 * POST /api/microsoft-365/usuarios (F4.3) → clientes `POST /portal/m365/users`, waiting up to 35 s (§19 B5). The answer
 * (with the one-time `temporaryPassword`) is relayed to the browser and never logged here (D11, §17.4).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<NextResponse> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const parsed = await parseBody(req, altaBody);
  if (!parsed.ok) return parsed.response;
  try {
    return relay(await call("clientes", "/portal/m365/users", { method: "POST", body: parsed.data, schema: m365ChangeResultSchema, identity: who.id, timeoutMs: M365_ALTA_TIMEOUT_MS }));
  } catch (err) {
    return fromError(err, "m365 alta");
  }
}
