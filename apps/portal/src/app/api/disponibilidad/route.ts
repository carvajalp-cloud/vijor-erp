import { NextResponse } from "next/server";

import { ventas } from "@/documentos/lib/ventas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const result = await ventas.availability();
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message }, { status: result.status });
  return NextResponse.json(result.data, { headers: { "cache-control": "no-store" } });
}
