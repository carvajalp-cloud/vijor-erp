import { callRaw, requireIdentity, streamPdf } from "@/lib/api";
import { notFoundProblem } from "@/lib/problem";
import { isUuid } from "@/lib/schemas";

/** GET /api/descargas/visitas/[id] (Plan B) → mesa `GET /portal/visits/:id/pdf` streamed; another account's visit → 404. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFoundProblem();
  return streamPdf(() => callRaw("mesa", `/portal/visits/${id}/pdf`, who.id), "visit pdf");
}
