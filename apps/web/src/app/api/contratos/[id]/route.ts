import { NextResponse } from "next/server";

import { fetchPdf, ventas } from "@/lib/ventas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN = /^[0-9a-f]{48}$/;
const ID = /^[0-9a-f-]{36}$/;

function params(req: Request, id: string) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  return ID.test(id) && TOKEN.test(token) ? { id, token, action: url.searchParams.get("accion") } : null;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p) return NextResponse.json({ status: 404, detail: "not found" }, { status: 404 });
  if (p.action === "pdf") {
    const pdf = await fetchPdf(`/contracts/${p.id}/public/pdf?token=${p.token}`);
    if (!pdf.ok) return NextResponse.json({ status: pdf.status, detail: "not found" }, { status: pdf.status });
    return new NextResponse(pdf.bytes, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${pdf.filename}"`, "cache-control": "no-store" } });
  }
  const result = await ventas.contractPublic(p.id, p.token);
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message }, { status: result.status });
  return NextResponse.json(result.data, { headers: { "cache-control": "no-store" } });
}

/** POST ?accion=codigo { channel } → one-time code · POST ?accion=firmar { code, signerName, accepted } → signature */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = params(req, id);
  if (!p) return NextResponse.json({ status: 404, detail: "not found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ status: 400, detail: "invalid json" }, { status: 400 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined;
  const result =
    p.action === "codigo"
      ? await ventas.requestOtp(p.id, p.token, body["channel"] === "email" ? "email" : "whatsapp", ip)
      : p.action === "firmar"
        ? await ventas.sign(p.id, p.token, body, ip)
        : null;
  if (!result) return NextResponse.json({ status: 404, detail: "not found" }, { status: 404 });
  if (!result.ok) return NextResponse.json({ status: result.status, detail: result.message, errors: result.errors ?? [] }, { status: result.status });
  return NextResponse.json(result.data, { status: 201 });
}
