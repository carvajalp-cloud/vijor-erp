import { proxyDocument } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** Proposal PDF: the stored one once sent, a "BORRADOR" render before. ventas `GET /proposals/:id/pdf` (admin, ventas). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Documento no encontrado.", { status: 404 });
  return proxyDocument("ventas", `/proposals/${id}/pdf`, `propuesta-${id}.pdf`);
}
