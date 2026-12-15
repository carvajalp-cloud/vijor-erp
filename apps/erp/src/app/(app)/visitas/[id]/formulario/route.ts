import { proxyDocument } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** O4: the signed service form of a finished visit (mesa `GET /visits/:id/form`, user's token). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Documento no encontrado.", { status: 404 });
  return proxyDocument("mesa", `/visits/${id}/form`, `formulario-atencion-${id}.pdf`);
}
