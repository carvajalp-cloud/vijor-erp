import { Select } from "@vijor/ui";
import Link from "next/link";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import { Empty, PageHeader, Panel, ServiceProblem, Stat } from "@/components/ui";
import { setTeamProfileAction } from "@/lib/actions";
import { apiResult, tryApi } from "@/lib/api";
import { FUNNEL, SCORE_LABEL, TEAM_PROFILE, money } from "@/lib/format";
import { type SearchParams, one } from "@/lib/params";

interface Row { ownerId: string; ownerName: string; profile: string | null; scores: Record<string, number>; targets: Record<string, number> | null; progress: Record<string, number> }
interface Weekly { from: string; to: string; rows: Row[]; funnel: { step: string; count: number; value: string }[]; overdue: { ownerId: string; count: number }[] }
interface Member { ownerId: string; name: string; profile: string | null; active: boolean }
interface RenewalSummary { al_dia: number; por_vencer: number; vencido: number; cerrado: number }

const day = (iso: string) => new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "short" }).format(new Date(iso));
const shift = (iso: string, days: number) => new Date(new Date(iso).getTime() + days * 86_400_000 + 12 * 3_600_000).toISOString().slice(0, 10);

/** Manual "cierre de semana" (viernes 16:00): each person's numbers against the manual's targets, the funnel and what is late. */
export default async function TableroComercialPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const week = /^\d{4}-\d{2}-\d{2}$/.test(one(sp["week"])) ? one(sp["week"]) : "";
  const [res, team, renewals, session] = await Promise.all([
    apiResult<Weekly>("ventas", `/reports/weekly-activity${week ? `?week=${week}` : ""}`),
    tryApi<Member[]>("ventas", "/sales-team", []),
    tryApi<RenewalSummary | null>("clientes", "/renewals/summary", null),
    auth(),
  ]);
  const isAdmin = (session?.roles ?? []).includes("admin");
  if (!res.ok) return <div className="space-y-6"><PageHeader title="Tablero comercial" /><ServiceProblem what="Ventas" status={res.status} /></div>;
  const w = res.data;
  const overdue = Object.fromEntries(w.overdue.map((o) => [o.ownerId, o.count]));
  const metrics = Object.keys(SCORE_LABEL);
  const pipelineValue = w.funnel.reduce((s, f) => s + Number(f.value), 0);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tablero comercial"
        subtitle={`Semana del ${day(w.from)} al ${day(shift(w.to, -1))}`}
        actions={
          <div className="flex gap-2">
            <Link className="pill border border-line bg-white" href={`/tablero-comercial?week=${shift(w.from, -7)}`}>← Semana anterior</Link>
            <Link className="pill border border-line bg-white" href="/tablero-comercial">Esta semana</Link>
            <Link className="pill border border-line bg-white" href={`/tablero-comercial?week=${shift(w.from, 7)}`}>Siguiente →</Link>
          </div>
        }
      />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Oportunidades abiertas" value={w.funnel.reduce((s, f) => s + f.count, 0)} />
        <Stat label="Valor estimado del embudo" value={money(pipelineValue)} />
        <Stat label="Vencimientos por renovar (60 días)" value={renewals ? renewals.por_vencer : "—"} hint={renewals ? `${renewals.vencido} ya vencidos` : "Clientes no disponible"} />
        <Stat label="Tareas atrasadas" value={w.overdue.reduce((s, o) => s + o.count, 0)} />
      </div>

      <Panel title="Actividad de la semana por persona" testId="weekly-table">
        {w.rows.length === 0 ? (
          <Empty text="Nadie registró actividad esta semana." />
        ) : (
          <div className="overflow-x-auto">
            <table className="data mt-3">
              <thead><tr><th>Persona</th>{metrics.map((m) => <th key={m} className="text-right">{SCORE_LABEL[m]}</th>)}<th className="text-right">Atrasadas</th></tr></thead>
              <tbody>
                {w.rows.map((r) => (
                  <tr key={r.ownerId}>
                    <td>{r.ownerName}<span className="block text-xs text-muted">{r.profile ? TEAM_PROFILE[r.profile] : "Sin metas"}</span></td>
                    {metrics.map((m) => {
                      const t = r.targets?.[m];
                      const pct = r.progress[m];
                      const tone = pct === undefined ? "" : pct >= 100 ? "text-green-700 font-semibold" : pct >= 70 ? "text-amber-700" : "text-red-600";
                      return (
                        <td key={m} className={`text-right ${tone}`}>
                          {r.scores[m] ?? 0}
                          {t ? <span className="block text-xs text-muted">de {t} · {pct} %</span> : null}
                        </td>
                      );
                    })}
                    <td className={`text-right ${(overdue[r.ownerId] ?? 0) > 0 ? "font-semibold text-red-600" : ""}`}>{overdue[r.ownerId] ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-muted">Metas semanales del manual: vendedora 150 llamadas, 100 mensajes de LinkedIn, 75 correos, 15 conversaciones, 3 diagnósticos y 2 propuestas; supervisora 50 empresas nuevas; dirección 30 contactos de alto nivel.</p>
      </Panel>

      <Panel title="Embudo hoy">
        <table className="data mt-3">
          <thead><tr><th>Paso</th><th className="text-right">Oportunidades</th><th className="text-right">Valor estimado</th></tr></thead>
          <tbody>
            {Object.entries(FUNNEL).map(([k, v]) => {
              const f = w.funnel.find((x) => x.step === k);
              return (
                <tr key={k}><td><Link href={`/leads?funnelStep=${k}`} className="text-brand hover:underline">{v}</Link></td><td className="text-right">{f?.count ?? 0}</td><td className="text-right">{money(f?.value ?? "0")}</td></tr>
              );
            })}
          </tbody>
        </table>
      </Panel>

      {isAdmin ? (
        <Panel title="Equipo y metas">
          <p className="mt-1 text-sm text-muted">Cada persona aparece aquí después de su primera actividad. Elige su perfil para comparar contra las metas del manual.</p>
          <ul className="mt-3 divide-y divide-line">
            {team.map((m) => (
              <li key={m.ownerId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>{m.name}</span>
                <ActionForm action={setTeamProfileAction} submitLabel="Guardar" variant="ghost" resetOnSuccess={false} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="ownerId" value={m.ownerId} />
                  <Select name="profile" defaultValue={m.profile ?? ""} aria-label={`Perfil de ${m.name}`}>
                    <option value="">Sin metas</option>
                    {Object.entries(TEAM_PROFILE).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </Select>
                </ActionForm>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
