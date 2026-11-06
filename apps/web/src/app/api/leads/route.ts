import { NextResponse } from "next/server";

import { ventas } from "@/lib/ventas";

export const runtime = "nodejs";

/** Browser → site → ventas. The site adds nothing: ventas validates, verifies Turnstile, throttles and audits. */
export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ status: 400, detail: "invalid json" }, { status: 400 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined;
  const result = await ventas.createLead(body, ip);
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message, errors: result.errors ?? [] }, { status: result.status });
  return NextResponse.json(result.data, { status: 201 });
}
