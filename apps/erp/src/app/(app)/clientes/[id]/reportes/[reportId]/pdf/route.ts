import { proxyDocument } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** "Descargar PDF" of a monthly report (Phase 5 §12.2): reportes `GET /reports/:id/pdf` with the user's token (recorded as a download). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; reportId: string }> }): Promise<Response> {
  const { id, reportId } = await params;
  if (!isUuid(id) || !isUuid(reportId)) return new Response("Documento no encontrado.", { status: 404 });
  return proxyDocument("reportes", `/reports/${reportId}/pdf`, `reporte-${reportId}.pdf`);
}
