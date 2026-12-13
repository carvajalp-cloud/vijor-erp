import { Select, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { FUNNEL, PRIORITY_LABEL, STAGES, dateTime } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";

interface Lead {
  id: string;
  stage: string;
  contactName: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  need: string;
  channel: string;
  ownerId: string | null;
  ownerName: string | null;
  funnelStep: string | null;
  priority: number | null;
  sector: string | null;
  nextActionAt: string | null;
  createdAt: string;
  visitRequests: { status: string; wantedAt: string | null }[];
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const stage = one(sp["stage"]);
  const f = { stage: STAGES[stage] ? stage : "", funnelStep: FUNNEL[one(sp["funnelStep"])] ? one(sp["funnelStep"]) : "", priority: one(sp["priority"]), owner: one(sp["owner"]), q: one(sp["q"]), batch: one(sp["batch"]) };
  const leads = await tryApi<Lead[]>("ventas", `/leads${qs({ limit: 200, ...f })}`, []);
  const link = (patch: Record<string, string>) => `/leads${qs({ ...f, ...patch })}`;
  return (
    <div>
      <PageHeader
        title="Leads y prospectos"
        subtitle="Todo lo que entra por el sitio, WhatsApp o correo, y los prospectos que busca el equipo"
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/leads/importar" className={buttonClasses("secondary", "sm")}>Importar CSV</Link>
            <Link href="/leads/new" className={buttonClasses("primary", "sm")}>Nuevo lead</Link>
          </div>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Link href={link({ stage: "" })} className={`pill ${!f.stage ? "bg-brand text-white" : "bg-white text-ink border border-line"}`}>Todas las etapas</Link>
        {Object.entries(STAGES).map(([k, v]) => (
          <Link key={k} href={link({ stage: k })} className={`pill ${f.stage === k ? "bg-brand text-white" : "bg-white text-ink border border-line"}`}>{v}</Link>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <Link href={link({ funnelStep: "" })} className={`pill ${!f.funnelStep ? "bg-brand-dark text-white" : "bg-white text-ink border border-line"}`}>Todo el embudo</Link>
        {Object.entries(FUNNEL).map(([k, v]) => (
          <Link key={k} href={link({ funnelStep: k })} className={`pill ${f.funnelStep === k ? "bg-brand-dark text-white" : "bg-white text-ink border border-line"}`}>{v}</Link>
        ))}
      </div>
      <form className="mb-4 space-y-2 text-sm" action="/leads" method="get">
        {Object.entries(f).map(([k, v]) => (k === "q" || k === "owner" || k === "priority" || !v ? null : <input key={k} type="hidden" name={k} value={v} />))}
        <div className="flex flex-wrap gap-2">
          <Select name="owner" defaultValue={f.owner} aria-label="Responsable">
            <option value="">Todos</option>
            <option value="me">Míos</option>
            <option value="none">Sin asignar</option>
          </Select>
          <Select name="priority" defaultValue={f.priority} aria-label="Prioridad">
            <option value="">Toda prioridad</option>
            {Object.entries(PRIORITY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </div>
        <div className="flex flex-wrap gap-2">
          <input name="q" defaultValue={f.q} placeholder="Buscar nombre, empresa, RUC, teléfono…" className="min-w-64 rounded-lg border border-line px-3 py-2" />
          <button className={buttonClasses("ghost", "sm")}>Buscar</button>
        </div>
      </form>
      {leads.length === 0 ? (
        <Empty text="No hay leads con estos filtros." />
      ) : (
        <table className="data" data-testid="leads-table">
          <thead><tr><th>Contacto</th><th>Empresa</th><th>Embudo</th><th>Prioridad</th><th>Responsable</th><th>Próximo paso</th><th>Etapa</th><th>Creado</th></tr></thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id}>
                <td>
                  <Link href={`/leads/${l.id}`} className="font-medium text-brand hover:underline">{l.contactName}</Link>
                  <span className="block text-xs text-muted">{l.phone ?? l.email ?? ""}</span>
                </td>
                <td>{l.company ?? "—"}{l.sector ? <span className="block text-xs text-muted">{l.sector}</span> : null}</td>
                <td>{l.funnelStep ? FUNNEL[l.funnelStep] : "—"}</td>
                <td>{l.priority ?? "—"}</td>
                <td>{l.ownerName ?? (l.ownerId ? "—" : "Sin asignar")}</td>
                <td>{l.nextActionAt ? dateTime(l.nextActionAt) : ["ganado", "perdido", "spam"].includes(l.stage) ? "—" : <span className="text-red-600">Sin próximo paso</span>}</td>
                <td><Pill value={l.stage} label={STAGES[l.stage]} /></td>
                <td>{dateTime(l.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
