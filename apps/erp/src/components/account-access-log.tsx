import { Button, Field, Input, Select, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Panel, ServiceProblem } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { qs } from "@/lib/params";
import type { AccessLogItem, AccessLogPage } from "@/lib/types";

/** Staff labels of the portal's "Quién" filter (§5.5 `quien`). */
const WHO: { key: "todos" | "vijor" | "equipo"; label: string }[] = [
  { key: "todos", label: "Todos" },
  { key: "vijor", label: "Vijor Networks" },
  { key: "equipo", label: "Equipo del cliente" },
];
const SOURCE: Record<string, string> = { consulta: "Consulta", sesion_remota: "Sesión remota", m365: "Microsoft 365", portal_login: "Entrada al portal" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The same sentences the customer reads in the portal's Bitácora (§12.1), so staff see exactly what the customer sees.
const APP_SUFFIX: Record<string, string> = { erp: " desde el sistema interno", tecnico: " desde la app de técnicos", portal: " desde el portal", api: "" };
const VERB: Record<string, string> = { consulta: "consultó", descarga: "descargó", cambio: "modificó" };
const RESOURCE: Record<string, string> = {
  cuenta: "los datos de tu cuenta",
  contratos: "tus contratos",
  tickets: "tus tickets",
  ticket: "el ticket {{label}}",
  equipos: "tu inventario de equipos",
  visitas: "tus visitas",
  facturas: "tus facturas",
  factura: "la factura {{label}}",
  nota_credito: "la nota de crédito {{label}}",
  medio_pago: "tu medio de pago",
  // `monitoreo` stays: Phase ≤ 7 rows, and integraciones' staff reads of the NetOps data (@CustomerData("monitoreo"))
  monitoreo: "el monitoreo de tus equipos",
  integraciones: "tus datos en Vijor NetOps",
  respaldos: "el estado de tus respaldos",
  microsoft_365: "tus usuarios de Microsoft 365",
  reportes: "tus reportes mensuales",
  reporte: "el reporte de {{label}}",
  bitacora: "esta bitácora",
  mensajes: "tus mensajes de WhatsApp y correo",
  visita: "la visita {{label}}",
  sla: "los tiempos de atención de tus tickets",
};
const REMOTE_VERB: Record<string, string> = { sesion_remota: "abrió una sesión remota en", comando: "ejecutó un comando en", script: "ejecutó un script en" };

function actorOf(a: AccessLogItem["actor"]): string {
  if (a.kind === "sistema") return "Sistema de Vijor Networks";
  const name = a.name ?? "Alguien";
  return a.kind === "staff" ? `${name} (Vijor Networks)` : name;
}

function resourceOf(resource: string, label: string | null): string {
  const tpl = RESOURCE[resource];
  if (!tpl) return resource;
  if (resource === "visita" && !label) return "una visita";
  return tpl.replace("{{label}}", label ?? "");
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** One row as a sentence of the portal's Bitácora (§12.1), e.g. "Ana Pérez (Vijor Networks) consultó el ticket TK-2026-0012 desde el sistema interno." */
export function accessSentence(r: AccessLogItem): string {
  const actor = actorOf(r.actor);
  if (r.actor.kind === "sistema" && r.resource === "reporte" && r.action === "descarga") {
    return `Se descargó el reporte de ${r.resourceLabel ?? ""} con el enlace enviado por WhatsApp o correo.`;
  }
  if (r.source === "sesion_remota") {
    const action = str(r.detail["action"]) ?? "sesion_remota";
    return `${actor} ${REMOTE_VERB[action] ?? REMOTE_VERB["sesion_remota"]} ${str(r.detail["hostname"]) ?? r.resourceLabel ?? "un equipo"}.`;
  }
  if (r.source === "m365") {
    const upn = str(r.detail["upn"]) ?? r.resourceLabel ?? "";
    const verb = str(r.detail["action"]) === "baja" ? "dio de baja a" : "dio de alta a";
    return `${actor} ${verb} ${upn} en Microsoft 365${str(r.detail["status"]) === "fallido" ? " (no se completó)" : ""}.`;
  }
  if (r.source === "portal_login") return `${actor} entró al portal.`;
  return `${actor} ${VERB[r.action] ?? r.action} ${resourceOf(r.resource, r.resourceLabel)}${APP_SUFFIX[r.actor.app] ?? ""}.`;
}

/** The "Bitácora" tab of /clientes/[id] (§12.2): the same rows the customer sees in the portal (staff view). */
export async function AccountAccessLogTab({ accountId, quien: rawWho, desde: rawFrom, hasta: rawTo, cursor }: { accountId: string; quien: string; desde: string; hasta: string; cursor: string }) {
  const quien = WHO.some((w) => w.key === rawWho) ? rawWho : "todos";
  const desde = DAY.test(rawFrom) ? rawFrom : "";
  const hasta = DAY.test(rawTo) ? rawTo : "";
  const page = await apiResult<AccessLogPage>("reportes", `/accounts/${accountId}/access-log${qs({ quien, desde, hasta, limit: 50, cursor: cursor.slice(0, 300) })}`);
  return (
    <div className="space-y-6" data-testid="tab-bitacora">
      <Panel title="Bitácora de accesos" testId="account-access-log">
        <p className="mt-1 text-sm text-muted">
          Lo que el cliente ve en el portal: los accesos de nuestro equipo a sus datos, las sesiones remotas, los cambios de Microsoft 365 y lo que hacen en el portal las personas de su empresa.
        </p>
        <form method="get" action={`/clientes/${accountId}`} className="mt-3 flex flex-wrap items-end gap-3" data-testid="access-log-filters">
          <input type="hidden" name="tab" value="bitacora" />
          <Field label="Quién" htmlFor="al-quien">
            <Select id="al-quien" name="quien" defaultValue={quien}>
              {WHO.map((w) => (
                <option key={w.key} value={w.key}>{w.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Desde" htmlFor="al-desde">
            <Input id="al-desde" name="desde" type="date" defaultValue={desde} />
          </Field>
          <Field label="Hasta" htmlFor="al-hasta">
            <Input id="al-hasta" name="hasta" type="date" defaultValue={hasta} />
          </Field>
          <Button type="submit" variant="secondary" size="sm">Filtrar</Button>
        </form>
        {!page.ok ? (
          <div className="mt-3"><ServiceProblem what="Bitácora" status={page.status} /></div>
        ) : page.data.items.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No hay accesos en este período.</p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="data" data-testid="access-log-table">
                <thead>
                  <tr><th>Fecha</th><th>Qué pasó</th><th>Tipo</th></tr>
                </thead>
                <tbody>
                  {page.data.items.map((r) => (
                    <tr key={r.id} data-testid="access-log-row">
                      <td className="whitespace-nowrap">{dateTime(r.at)}</td>
                      <td>{accessSentence(r)}</td>
                      <td>{SOURCE[r.source] ?? r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {page.data.nextCursor ? (
              <Link
                href={`/clientes/${accountId}${qs({ tab: "bitacora", quien, desde, hasta, cursor: page.data.nextCursor })}`}
                className={`${buttonClasses("secondary", "sm")} mt-3`}
              >
                Ver más antiguos
              </Link>
            ) : null}
          </>
        )}
      </Panel>
    </div>
  );
}
