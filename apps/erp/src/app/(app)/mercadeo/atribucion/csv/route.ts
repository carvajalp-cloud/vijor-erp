import { auth } from "@/auth";
import { attributionQuery } from "@/components/merc-attribution";
import { proxyCsv } from "@/lib/api";
import { qs } from "@/lib/params";
import { MERC, hasRole } from "@/lib/roles";

/** "Descargar CSV" of the Atribución tab (§10.8): mercadeo `GET /attribution.csv` with the user's token. */
export async function GET(req: Request): Promise<Response> {
  const session = await auth();
  if (!hasRole(session?.roles, MERC)) return new Response("Tu usuario no tiene acceso a esta descarga.", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
  const q = attributionQuery(new URL(req.url).searchParams);
  return proxyCsv("mercadeo", `/attribution.csv${qs({ model: q.model, by: q.by, from: q.from, to: q.to })}`, `vijor-atribucion-${q.model}-${q.by}.csv`);
}
