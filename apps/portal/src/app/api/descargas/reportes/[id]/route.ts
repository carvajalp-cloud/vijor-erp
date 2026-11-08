import { callRaw, requireIdentity, streamPdf } from "@/lib/api";
import { notFoundProblem } from "@/lib/problem";
import { isUuid } from "@/lib/schemas";

/**
 * GET /api/descargas/reportes/[id] (F6.8) → reportes `GET /portal/reports/:id/pdf` streamed. The path starts with no
 * service module name, so no Caddy `api_route` can shadow it (§19 B3); another account's report → 404.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFoundProblem();
  return streamPdf(() => callRaw("reportes", `/portal/reports/${id}/pdf`, who.id), "report pdf");
}
