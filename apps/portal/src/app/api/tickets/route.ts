import type { NextResponse } from "next/server";

import { call, fromError, parseBody, relay, requireIdentity } from "@/lib/api";
import { ticketBody, ticketDetailSchema } from "@/lib/schemas";

/** POST /api/tickets (F2) → mesa `POST /portal/tickets`; the account comes only from the token (D3). */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<NextResponse> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const parsed = await parseBody(req, ticketBody);
  if (!parsed.ok) return parsed.response;
  try {
    return relay(await call("mesa", "/portal/tickets", { method: "POST", body: parsed.data, schema: ticketDetailSchema, identity: who.id }));
  } catch (err) {
    return fromError(err, "ticket create");
  }
}
