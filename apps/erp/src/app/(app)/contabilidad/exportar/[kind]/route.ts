import { auth } from "@/auth";
import { proxyCsv } from "@/lib/api";
import { qs } from "@/lib/params";
import { CONTA, hasRole } from "@/lib/roles";

/**
 * Phase 6 (§10, F4): "Descargar CSV" of the Exportar tab and of "Cuentas por cobrar". The kind picks the contabilidad
 * export; only well-formed query values reach the service (its strict DTO answers 400 with a Spanish message
 * otherwise). The file name (with `-provisional` when it applies) is the service's.
 */
const KINDS: Record<string, { path: string; query: "range" | "ledger" | "at" }> = {
  diario: { path: "/exports/journal.csv", query: "range" },
  balance: { path: "/exports/trial-balance.csv", query: "range" },
  mayor: { path: "/exports/ledger.csv", query: "ledger" },
  itbms: { path: "/exports/itbms.csv", query: "range" },
  "itbms-detalle": { path: "/exports/itbms-detalle.csv", query: "range" },
  cxc: { path: "/exports/cxc.csv", query: "at" },
};
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const CODE = /^[0-9]{3,8}$/;
const TEXT = { "content-type": "text/plain; charset=utf-8" } as const;

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }): Promise<Response> {
  const session = await auth();
  if (!hasRole(session?.roles, CONTA)) return new Response("Tu usuario no tiene acceso a esta descarga.", { status: 403, headers: TEXT });
  const { kind: raw } = await params;
  const kind = raw.replace(/\.csv$/, "");
  const spec = KINDS[kind];
  if (!spec) return new Response("Archivo no encontrado.", { status: 404, headers: TEXT });
  const u = new URL(req.url).searchParams;
  const from = u.get("from") ?? "";
  const to = u.get("to") ?? "";
  if (spec.query === "at") {
    const at = u.get("at") ?? "";
    if (at !== "" && !DAY.test(at)) return new Response("La fecha debe tener el formato AAAA-MM-DD.", { status: 400, headers: TEXT });
    return proxyCsv("contabilidad", `${spec.path}${qs({ at })}`, `vijor-cxc-${at || "hoy"}.csv`);
  }
  if (!PERIOD.test(from) || !PERIOD.test(to)) return new Response("El período debe tener el formato AAAA-MM.", { status: 400, headers: TEXT });
  if (from > to) return new Response("El mes «Desde» no puede ser posterior al mes «Hasta».", { status: 400, headers: TEXT });
  if (spec.query === "ledger") {
    const account = u.get("account") ?? "";
    if (!CODE.test(account)) return new Response("Elige una cuenta.", { status: 400, headers: TEXT });
    return proxyCsv("contabilidad", `${spec.path}${qs({ account, from, to })}`, `vijor-mayor-${account}-${from}_${to}.csv`);
  }
  return proxyCsv("contabilidad", `${spec.path}${qs({ from, to })}`, `vijor-${kind}-${from}_${to}.csv`);
}
