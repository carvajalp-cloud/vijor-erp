import Link from "next/link";

import { Pill, ServiceProblem, Stat } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import { MSG_STATUS, STAGES, dateTime, money } from "@/lib/format";
import type { HelpdeskStats } from "@/lib/types";

interface Lead { id: string; stage: string; contactName: string; company: string | null; createdAt: string }
interface Contract { id: string; number: string; status: string; monthlyTotal: string; account: { company: string } }
interface Message { id: string; direction: string; channel: string; toAddr: string; fromAddr: string | null; templateCode: string | null; status: string; at: string; body: string }

export default async function Dashboard() {
  const [leads, quotes, contracts, accounts, messages, helpdesk] = await Promise.all([
    tryApi<Lead[]>("ventas", "/leads?limit=200", []),
    tryApi<{ id: string; status: string }[]>("ventas", "/quotes", []),
    tryApi<Contract[]>("clientes", "/contracts", []),
    tryApi<{ id: string }[]>("clientes", "/accounts?status=activo", []),
    tryApi<Message[]>("notificaciones", "/messages?limit=8", []),
    apiResult<HelpdeskStats>("mesa", "/stats/helpdesk"),
  ]);
  const byStage = Object.keys(STAGES).map((s) => ({ stage: s, n: leads.filter((l) => l.stage === s).length }));
  const mrr = contracts.filter((c) => c.status === "activo" || c.status === "renovado" || c.status === "por_vencer").reduce((a, c) => a + Number(c.monthlyTotal), 0);

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Leads abiertos" value={leads.filter((l) => !["ganado", "perdido"].includes(l.stage)).length} hint={`${leads.length} en total`} />
        <Stat label="Cotizaciones enviadas" value={quotes.filter((q) => q.status === "enviada").length} hint={`${quotes.filter((q) => q.status === "aceptada").length} aceptadas`} />
        <Stat label="Clientes activos" value={accounts.length} hint={`${contracts.filter((c) => c.status !== "cancelado").length} contratos`} />
        <Stat label="Mensualidades contratadas" value={money(mrr.toFixed(2))} hint="ITBMS incluido" />
      </div>
      <section>
        <h2 className="mb-3 text-lg font-bold">Pipeline</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          {byStage.map((s) => (
            <Link key={s.stage} href={`/leads?stage=${s.stage}`} className="rounded-xl border border-line bg-white p-3 hover:border-brand">
              <Pill value={s.stage} label={STAGES[s.stage]} />
              <p className="mt-2 text-2xl font-extrabold">{s.n}</p>
            </Link>
          ))}
        </div>
      </section>
      <section data-testid="helpdesk-stats">
        <div className="mb-3 flex items-end justify-between gap-3">
          <h2 className="text-lg font-bold">Mesa de ayuda</h2>
          <Link href="/tickets" className="text-sm text-brand hover:underline">Ver la cola</Link>
        </div>
        {helpdesk.ok ? (
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Tickets abiertos" value={helpdesk.data.open} />
            <Stat label="Sin asignar" value={helpdesk.data.unassigned} />
            <Stat label="SLA en riesgo" value={helpdesk.data.atRisk} />
            <Stat label="Incumplidos del mes" value={helpdesk.data.breachedThisMonth} />
            <Stat label="Visitas de hoy" value={helpdesk.data.visitsToday} />
            <Stat label="Sin llegada marcada" value={helpdesk.data.missingCheckins} />
          </div>
        ) : (
          <ServiceProblem what="Mesa de ayuda" status={helpdesk.status} />
        )}
      </section>
      <section>
        <h2 className="mb-3 text-lg font-bold">Últimos leads</h2>
        <table className="data">
          <thead><tr><th>Contacto</th><th>Empresa</th><th>Etapa</th><th>Creado</th></tr></thead>
          <tbody>
            {leads.slice(0, 8).map((l) => (
              <tr key={l.id}>
                <td><Link href={`/leads/${l.id}`} className="font-medium text-brand hover:underline">{l.contactName}</Link></td>
                <td>{l.company ?? "—"}</td>
                <td><Pill value={l.stage} label={STAGES[l.stage]} /></td>
                <td>{dateTime(l.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2 className="mb-3 text-lg font-bold">Últimos mensajes</h2>
        <table className="data">
          <thead><tr><th>Cuándo</th><th>Canal</th><th>Para / de</th><th>Plantilla</th><th>Estado</th></tr></thead>
          <tbody>
            {messages.map((m) => (
              <tr key={m.id}>
                <td>{dateTime(m.at)}</td>
                <td>{m.channel}</td>
                <td>{m.direction === "out" ? m.toAddr : `de ${m.fromAddr ?? ""}`}</td>
                <td>{m.templateCode ?? (m.direction === "in" ? m.body.slice(0, 40) : "—")}</td>
                <td><Pill value={m.status} label={MSG_STATUS[m.status]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <Link href="/mensajes" className="mt-2 inline-block text-sm text-brand hover:underline">Ver todos</Link>
      </section>
    </div>
  );
}
