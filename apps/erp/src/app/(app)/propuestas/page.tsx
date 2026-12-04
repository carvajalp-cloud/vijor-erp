import Link from "next/link";

import { Empty, PageHeader, Pill, ServiceProblem } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { PROPOSAL_STATUS, dateTime, money } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";

interface Row { id: string; number: string; title: string; status: string; total: string; marginPercent: string | null; createdAt: string; submittedAt: string | null; lead: { id: string; contactName: string; company: string | null; ownerName: string | null } }

export default async function PropuestasPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const status = PROPOSAL_STATUS[one(sp["status"])] ? one(sp["status"]) : "";
  const res = await apiResult<Row[]>("ventas", `/proposals${qs({ status, limit: 200 })}`);
  return (
    <div>
      <PageHeader title="Propuestas de proyecto" subtitle="Equipos, licencias e instalaciones. Se crean desde la ficha del lead; ninguna sale sin la aprobación de Pablo." />
      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/propuestas" className={`pill ${!status ? "bg-brand text-white" : "border border-line bg-white"}`}>Todas</Link>
        {Object.entries(PROPOSAL_STATUS).map(([k, v]) => (
          <Link key={k} href={`/propuestas?status=${k}`} className={`pill ${status === k ? "bg-brand text-white" : "border border-line bg-white"}`}>{v}</Link>
        ))}
      </div>
      {!res.ok ? (
        <ServiceProblem what="Ventas" status={res.status} />
      ) : res.data.length === 0 ? (
        <Empty text="No hay propuestas en este estado." />
      ) : (
        <table className="data" data-testid="proposals-table">
          <thead><tr><th>Número</th><th>Cliente</th><th>Título</th><th>Estado</th><th>Total</th><th>Margen</th><th>Responsable</th><th>Creada</th></tr></thead>
          <tbody>
            {res.data.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/propuestas/${p.id}`} className="font-medium text-brand hover:underline">{p.number}</Link></td>
                <td><Link href={`/leads/${p.lead.id}`} className="hover:underline">{p.lead.company ?? p.lead.contactName}</Link></td>
                <td>{p.title}</td>
                <td><Pill value={p.status} label={PROPOSAL_STATUS[p.status]} /></td>
                <td>{money(p.total)}</td>
                <td className={p.marginPercent !== null && Number(p.marginPercent) < 20 ? "font-semibold text-red-600" : ""}>{p.marginPercent ?? "—"} %</td>
                <td>{p.lead.ownerName ?? "—"}</td>
                <td>{dateTime(p.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
