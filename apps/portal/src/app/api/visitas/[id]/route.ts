import { NextResponse } from "next/server";

import { clientCtx, ventas } from "@/documentos/lib/ventas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN = /^[0-9a-f]{48}$/;
const ID = /^[0-9a-f-]{36}$/;

function params(req: Request, id: string): { id: string; token: string } | null {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  return ID.test(id) && TOKEN.test(token) ? { id, token } : null;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p) return NextResponse.json({ status: 404, detail: "not found" }, { status: 404 });
  const result = await ventas.visitStatus(p.id, p.token);
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message }, { status: result.status });
  return NextResponse.json(result.data, { headers: { "cache-control": "no-store" } });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p) return NextResponse.json({ status: 404, detail: "not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { reason?: string };
  const result = await ventas.cancelVisit(p.id, p.token, body.reason, clientCtx(req));
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message }, { status: result.status });
  return NextResponse.json(result.data);
}
