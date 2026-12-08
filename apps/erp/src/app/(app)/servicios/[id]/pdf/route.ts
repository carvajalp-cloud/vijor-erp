import { proxyDocument } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** A4: services proposal PDF (stored once sent; a fresh render before, "BORRADOR" until approved). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Documento no encontrado.", { status: 404 });
  return proxyDocument("ventas", `/service-proposals/${id}/pdf`, `propuesta-servicios-${id}.pdf`);
}
