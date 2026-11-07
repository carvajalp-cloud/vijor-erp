import { proxyDocument } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** "Descargar PDF" of an invoice: facturacion `GET /invoices/:id/pdf` with the user's token (RB roles). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Documento no encontrado.", { status: 404 });
  return proxyDocument("facturacion", `/invoices/${id}/pdf`, `factura-${id}.pdf`);
}
