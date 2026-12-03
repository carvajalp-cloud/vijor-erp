import { proxyDocument } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** «Ver factura» of a gasto: contabilidad `GET /expenses/:id/receipt` with the user's token. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Documento no encontrado.", { status: 404 });
  return proxyDocument("contabilidad", `/expenses/${id}/receipt`, `factura-gasto-${id}`);
}
