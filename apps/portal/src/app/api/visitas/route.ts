import { NextResponse } from "next/server";

import { clientCtx, ventas } from "@/documentos/lib/ventas";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ status: 400, detail: "invalid json" }, { status: 400 });
  const result = await ventas.requestVisit(body, clientCtx(req));
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message, errors: result.errors ?? [] }, { status: result.status });
  return NextResponse.json(result.data, { status: 201 });
}
