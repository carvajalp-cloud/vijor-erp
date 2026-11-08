import { NextResponse } from "next/server";

import { callPublic } from "@/lib/api";
import { NO_STORE } from "@/lib/problem";
import { isReportToken, isUuid } from "@/lib/schemas";

/**
 * GET /r/[id]/pdf?token= (F6.8, §19 M5): no session; streams reportes `GET /public/reports/:id/pdf?token=` (constant-time
 * token check, recorded there as the `sistema` download). Any upstream non-200 → `/r/[id]?invalido=1`.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const token = url.searchParams.get("token");
  const invalid = () => NextResponse.redirect(new URL(`/r/${isUuid(id) ? id : "x"}?invalido=1`, url.origin), { status: 303, headers: NO_STORE });
  if (!isUuid(id) || !isReportToken(token)) return invalid();
  try {
    const res = await callPublic("reportes", `/public/reports/${id.toLowerCase()}/pdf?token=${encodeURIComponent(token)}`);
    if (res.status !== 200 || !res.body) return invalid();
    const headers = new Headers(NO_STORE);
    headers.set("content-type", res.headers.get("content-type") ?? "application/pdf");
    const disposition = res.headers.get("content-disposition");
    if (disposition) headers.set("content-disposition", disposition);
    headers.set("x-robots-tag", "noindex");
    return new Response(res.body, { status: 200, headers });
  } catch (err) {
    console.error("[portal] public report:", err instanceof Error ? err.message : err);
    return invalid();
  }
}
