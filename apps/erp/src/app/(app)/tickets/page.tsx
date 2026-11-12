import { Field, Input, Select, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { auth } from "@/auth";
import { MesaJobsPanel } from "@/components/mesa-jobs";
import { SlaCell } from "@/components/sla";
import { Empty, PageHeader, Pill, ServiceProblem } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import { PRIORITY, TICKET_CHANNEL, TICKET_KIND, TICKET_STATUS, dateTime } from "@/lib/format";
import { ADMIN, hasRole } from "@/lib/roles";
import type { TechnicianView, TicketListItem } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 200;

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string => (typeof v === "string" ? v.trim() : "");
const known = (map: Record<string, string>, key: string): boolean => key !== "" && Object.hasOwn(map, key);

/** The filters as the user chose them, already validated: an invalid or empty value never reaches mesa's strict DTO. */
function readFilters(sp: Params) {
  const status = one(sp["status"]);
  const priority = one(sp["priority"]);
  const channel = one(sp["channel"]);
  const assigneeId = one(sp["assigneeId"]);
  const kind = one(sp["kind"]);
  return {
    status: status === "todos" || known(TICKET_STATUS, status) ? status : "",
    priority: known(PRIORITY, priority) ? priority : "",
    kind: known(TICKET_KIND, kind) ? kind : "",
    channel: known(TICKET_CHANNEL, channel) ? channel : "",
    assigneeId: assigneeId === "none" || UUID.test(assigneeId) ? assigneeId : "",
    q: one(sp["q"]).slice(0, 80).trim(),
  };
}

/** mesa query from the non-empty filters only; "" (default) = open tickets, "todos" = no status filter. */
function mesaQuery(f: ReturnType<typeof readFilters>): string {
  const qs = new URLSearchParams();
  if (f.status === "") qs.set("open", "true");
  else if (f.status !== "todos") qs.set("status", f.status);
  if (f.priority) qs.set("priority", f.priority);
  if (f.kind) qs.set("kind", f.kind);
  if (f.channel) qs.set("channel", f.channel);
  if (f.assigneeId) qs.set("assigneeId", f.assigneeId);
  if (f.q) qs.set("q", f.q);
  qs.set("limit", String(LIMIT));
  return qs.toString();
}

export default async function TicketsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const f = readFilters(await searchParams);
  const [session, result, technicians] = await Promise.all([
    auth(),
    apiResult<TicketListItem[]>("mesa", `/tickets?${mesaQuery(f)}`),
    tryApi<TechnicianView[]>("mesa", "/technicians", []),
  ]);
  const filtered = f.status !== "" || f.priority !== "" || f.kind !== "" || f.channel !== "" || f.assigneeId !== "" || f.q !== "";

  return (
    <div>
      <PageHeader
        title="Mesa de ayuda"
        subtitle="Una sola cola para WhatsApp, avisos de Vijor NetOps y solicitudes manuales"
        actions={<Link href="/tickets/new" className={buttonClasses("primary", "sm")}>Nuevo ticket</Link>}
      />
      {hasRole(session?.roles, ADMIN) ? <MesaJobsPanel /> : null}
      <form method="get" action="/tickets" className="mb-4 grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-3 lg:grid-cols-7" data-testid="tickets-filters">
        <Field label="Estado" htmlFor="f-status">
          <Select id="f-status" name="status" defaultValue={f.status}>
            <option value="">Abiertos</option>
            <option value="todos">Todos</option>
            {Object.entries(TICKET_STATUS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Prioridad" htmlFor="f-priority">
          <Select id="f-priority" name="priority" defaultValue={f.priority}>
            <option value="">Todas</option>
            {Object.entries(PRIORITY).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tipo" htmlFor="f-kind">
          <Select id="f-kind" name="kind" defaultValue={f.kind}>
            <option value="">Todos</option>
            {Object.entries(TICKET_KIND).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Canal" htmlFor="f-channel">
          <Select id="f-channel" name="channel" defaultValue={f.channel}>
            <option value="">Todos</option>
            {Object.entries(TICKET_CHANNEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Responsable" htmlFor="f-assignee">
          <Select id="f-assignee" name="assigneeId" defaultValue={f.assigneeId}>
            <option value="">Todos</option>
            <option value="none">Sin asignar</option>
            {technicians.map((t) => (
              <option key={t.id} value={t.id}>{t.name}{t.active ? "" : " (inactivo)"}</option>
            ))}
          </Select>
        </Field>
        <Field label="Texto" htmlFor="f-q">
          <Input id="f-q" name="q" defaultValue={f.q} maxLength={80} placeholder="Número, asunto o cliente" />
        </Field>
        <div className="flex items-end gap-2">
          <button type="submit" className={buttonClasses("primary", "sm")}>Filtrar</button>
          {filtered ? <Link href="/tickets" className={buttonClasses("ghost", "sm")}>Limpiar</Link> : null}
        </div>
      </form>

      {!result.ok ? (
        <ServiceProblem what="Mesa de ayuda" status={result.status} />
      ) : result.data.length === 0 ? (
        <Empty text={filtered ? "Ningún ticket coincide con estos filtros." : "No hay tickets abiertos. La cola está al día."} />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">
            {result.data.length === LIMIT ? `Se muestran los primeros ${LIMIT} tickets: usa los filtros para acotar.` : `${result.data.length} ticket(s)`}
          </p>
          <div className="overflow-x-auto">
            <table className="data" data-testid="tickets-table">
              <thead>
                <tr><th>Ticket</th><th>Cliente</th><th>Asunto</th><th>Canal</th><th>Tipo</th><th>Prioridad</th><th>Estado</th><th>Responsable</th><th>SLA</th></tr>
              </thead>
              <tbody>
                {result.data.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap">
                      <Link href={`/tickets/${t.id}`} className="font-medium text-brand hover:underline">{t.number}</Link>
                      <span className="block text-xs text-muted">{dateTime(t.openedAt)}</span>
                    </td>
                    <td>
                      {t.accountId && t.company ? (
                        <Link href={`/clientes/${t.accountId}`} className="hover:underline">{t.company}</Link>
                      ) : t.leadId ? (
                        <Link href={`/leads/${t.leadId}`} className="hover:underline">Prospecto</Link>
                      ) : (
                        (t.company ?? "—")
                      )}
                    </td>
                    <td>{t.subject}</td>
                    <td>{TICKET_CHANNEL[t.channel] ?? t.channel}</td>
                    <td>{TICKET_KIND[t.kind] ?? t.kind}</td>
                    <td><Pill value={t.priority} label={PRIORITY[t.priority]} /></td>
                    <td>
                      <span className="flex flex-wrap gap-1">
                        <Pill value={t.status} label={TICKET_STATUS[t.status]} />
                        {t.accountStatus === "suspendido" ? <Pill value="vencida" label="Cuenta suspendida" /> : null}
                      </span>
                    </td>
                    <td>{t.assignee?.name ?? <span className="text-muted">Sin asignar</span>}</td>
                    <td className="min-w-40"><SlaCell sla={t.sla} security={t.security} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
