import { proxyDocument } from "@/lib/api";
import { isUuid } from "@/lib/params";

/** Phase 14: one free-scan report of a lead, proxied from ventas (PDF). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; scanId: string }> }) {
  const { id, scanId } = await params;
  if (!isUuid(id) || !isUuid(scanId)) return new Response("Documento no encontrado.", { status: 404 });
  return proxyDocument("ventas", `/leads/${id}/escaneos/${scanId}`, `escaneo-${scanId.slice(0, 8)}.pdf`);
}
