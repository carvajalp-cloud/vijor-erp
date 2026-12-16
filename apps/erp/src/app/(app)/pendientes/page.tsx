import Link from "next/link";

import { TaskActions } from "@/components/activity-forms";
import { Empty, PageHeader, Panel, Pill, ServiceProblem, Stat } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { ACTIVITY_KIND, BUCKET, FUNNEL, PRIORITY_LABEL, dateTime } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";

interface Task {
  id: string;
  kind: string;
  subject: string | null;
  notes: string | null;
  dueAt: string;
  ownerName: string | null;
  auto: boolean;
  bucket: string;
  lead: { id: string; contactName: string; company: string | null; phone: string | null; email: string | null; stage: string; funnelStep: string | null; priority: number | null; linkedinUrl: string | null };
}
interface Pending {
  counts: Record<string, number>;
  tasks: Task[];
  withoutNextStep: { id: string; contactName: string; company: string | null; funnelStep: string | null; lastTouchAt: string | null; ownerName: string | null }[];
  toContact: { id: string; contactName: string; company: string | null; phone: string | null; priority: number | null; sector: string | null; signal: string | null }[];
}

/** Manual "Revisa el CRM: tareas del día y lista de la semana" — the first thing the vendedora opens every morning. */
export default async function PendientesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const scope = one(sp["scope"]) === "all" ? "all" : "me";
  const res = await apiResult<Pending>("ventas", `/pending${qs({ scope, days: 7 })}`);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Mis pendientes"
        subtitle="Tareas con fecha, oportunidades sin próximo paso y los prospectos por contactar hoy"
        actions={
          <div className="flex gap-2">
            <Link href="/pendientes" className={`pill ${scope === "me" ? "bg-brand text-white" : "border border-line bg-white"}`}>Míos</Link>
            <Link href="/pendientes?scope=all" className={`pill ${scope === "all" ? "bg-brand text-white" : "border border-line bg-white"}`}>De todo el equipo</Link>
          </div>
        }
      />
      {!res.ok ? (
        <ServiceProblem what="Ventas" status={res.status} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {Object.entries(BUCKET).map(([k, v]) => (
              <Stat key={k} label={v} value={res.data.counts[k] ?? 0} />
            ))}
          </div>
          {(["vencida", "hoy", "manana", "proxima"] as const).map((b) => {
            const tasks = res.data.tasks.filter((t) => t.bucket === b);
            if (tasks.length === 0) return null;
            return (
              <Panel key={b} title={`${BUCKET[b]} (${tasks.length})`} testId={`pending-${b}`}>
                <ul className="mt-3 divide-y divide-line">
                  {tasks.map((t) => (
                    <li key={t.id} className="grid gap-3 py-3 md:grid-cols-2">
                      <div>
                        <p className="font-medium">
                          <Pill value={t.bucket} label={ACTIVITY_KIND[t.kind] ?? t.kind} /> {t.subject ?? ""}
                        </p>
                        <p className="mt-1 text-sm">
                          <Link href={`/leads/${t.lead.id}`} className="text-brand hover:underline">{t.lead.company ?? t.lead.contactName}</Link>
                          {t.lead.company ? ` · ${t.lead.contactName}` : ""}
                          {t.lead.phone ? (
                            <>
                              {" · "}
                              <a href={`tel:${t.lead.phone}`} className="text-brand">{t.lead.phone}</a>
                              {" · "}
                              <a href={`https://wa.me/${t.lead.phone.replace(/\D/g, "")}`} className="text-brand" target="_blank" rel="noreferrer">WhatsApp</a> · <a href={`/mensajes?n=${t.lead.phone.replace(/\D/g, "")}`} className="text-brand">Ver chat</a>
                            </>
                          ) : null}
                          {t.lead.linkedinUrl ? <> · <a href={t.lead.linkedinUrl} className="text-brand" target="_blank" rel="noreferrer">LinkedIn</a></> : null}
                        </p>
                        <p className="text-xs text-muted">
                          {dateTime(t.dueAt)}
                          {t.lead.funnelStep ? ` · ${FUNNEL[t.lead.funnelStep]}` : ""}
                          {t.lead.priority ? ` · Prioridad ${t.lead.priority}` : ""}
                          {scope === "all" && t.ownerName ? ` · ${t.ownerName}` : ""}
                          {t.auto ? " · automática" : ""}
                        </p>
                      </div>
                      <TaskActions task={{ id: t.id, kind: t.kind, subject: t.subject, dueAt: t.dueAt, leadId: t.lead.id }} />
                    </li>
                  ))}
                </ul>
              </Panel>
            );
          })}
          {res.data.tasks.length === 0 ? <Empty text="No hay tareas con fecha en los próximos 7 días." /> : null}

          {res.data.withoutNextStep.length > 0 ? (
            <Panel title={`Sin próximo paso (${res.data.withoutNextStep.length})`} testId="pending-orphans">
              <p className="mt-1 text-sm text-muted">Regla 2 del manual: agenda el próximo paso o ciérrala como perdida con el motivo.</p>
              <table className="data mt-3">
                <thead><tr><th>Empresa / contacto</th><th>Embudo</th><th>Último toque</th>{scope === "all" ? <th>Responsable</th> : null}</tr></thead>
                <tbody>
                  {res.data.withoutNextStep.map((l) => (
                    <tr key={l.id}>
                      <td><Link href={`/leads/${l.id}`} className="text-brand hover:underline">{l.company ?? l.contactName}</Link></td>
                      <td>{l.funnelStep ? FUNNEL[l.funnelStep] : "—"}</td>
                      <td>{l.lastTouchAt ? dateTime(l.lastTouchAt) : "—"}</td>
                      {scope === "all" ? <td>{l.ownerName ?? "—"}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          ) : null}

          <Panel title="Por contactar (los de mayor prioridad primero)" testId="pending-to-contact">
            {res.data.toContact.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No hay prospectos nuevos sin tocar. <Link href="/leads/importar" className="text-brand hover:underline">Importa una lista</Link>.</p>
            ) : (
              <table className="data mt-3">
                <thead><tr><th>Empresa / contacto</th><th>Prioridad</th><th>Rubro</th><th>Señal</th><th>Teléfono</th></tr></thead>
                <tbody>
                  {res.data.toContact.map((l) => (
                    <tr key={l.id}>
                      <td><Link href={`/leads/${l.id}`} className="text-brand hover:underline">{l.company ?? l.contactName}</Link></td>
                      <td>{l.priority ? PRIORITY_LABEL[String(l.priority)] : "—"}</td>
                      <td>{l.sector ?? "—"}</td>
                      <td className="max-w-xs truncate">{l.signal ?? "—"}</td>
                      <td>{l.phone ? <a href={`tel:${l.phone}`} className="text-brand">{l.phone}</a> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
