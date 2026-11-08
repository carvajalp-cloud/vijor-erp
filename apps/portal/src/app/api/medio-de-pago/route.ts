import type { NextResponse } from "next/server";

import { call, fromError, parseBody, relay, requireIdentity } from "@/lib/api";
import { emptyBody, paymentSetupSchema } from "@/lib/schemas";

/**
 * POST /api/medio-de-pago (D7, F3) → facturacion `POST /portal/payment-setups` → `{ url, expiresAt, reused }`; the
 * browser navigates to the tokenized page of the public site. No `medio_pago.solicitado` (the link is on screen).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<NextResponse> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const parsed = await parseBody(req, emptyBody);
  if (!parsed.ok) return parsed.response;
  try {
    return relay(await call("facturacion", "/portal/payment-setups", { method: "POST", body: {}, schema: paymentSetupSchema, identity: who.id }));
  } catch (err) {
    return fromError(err, "payment setup");
  }
}
