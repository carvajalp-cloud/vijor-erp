import { callRaw, requireIdentity, streamPdf } from "@/lib/api";
import { notFoundProblem } from "@/lib/problem";
import { isUuid } from "@/lib/schemas";

/** GET /api/facturas/[id]/pdf (F3) → facturacion `GET /portal/invoices/:id/pdf` streamed; another account's id → 404. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const who = await requireIdentity();
  if (!who.ok) return who.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFoundProblem();
  return streamPdf(() => callRaw("facturacion", `/portal/invoices/${id}/pdf`, who.id), "invoice pdf");
}
