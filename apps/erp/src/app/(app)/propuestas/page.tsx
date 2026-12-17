import Link from "next/link";

import { auth } from "@/auth";
import { Empty, PageHeader, Pill, ServiceProblem } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import { PROPOSAL_STATUS, dateTime, money } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";
import copy from "@/messages/es-PA.json";

interface Row { id: string; number: string; title: string; status: string; total: string; marginPercent: string | null; createdAt: string; submittedAt: string | null; lead: { id: string; contactName: string; company: string | null; ownerName: string | null } }

interface ServiceRowList { id: string; number: string; status: keyof typeof copy.servicios.estado; mrcTotal: string; nrcTotal: string; createdAt: string; lead: { id: string; contactName: string; company: string | null; ownerName: string | null } }

function Tabs({ tipo, isAdmin }: { tipo: string; isAdmin: boolean }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-line pb-3">
      <Link href="/propuestas" className={`pill ${tipo === "servicios" ? "bg-brand text-white" : "border border-line bg-white"}`}>Servicios</Link>
      <Link href="/propuestas?tipo=proyectos" className={`pill ${tipo === "proyectos" ? "bg-brand text-white" : "border border-line bg-white"}`}>Proyectos</Link>
      {isAdmin ? <Link href="/servicios/comisiones" className="ml-auto text-sm font-semibold text-brand hover:underline">Comisiones</Link> : null}
    </div>
  );
}

/** Pablo 17-12: one «Propuestas» with two tabs (2027 services, projects); new ones start from the lead card. */
async function ServicesTab({ isAdmin }: { isAdmin: boolean }) {
  const rows = await tryApi<ServiceRowList[]>("ventas", "/service-proposals?limit=100", []);
  const usd = (a: string) => `US$${Number(a).toFixed(2)}`;
  const sorted = [...rows.filter((r) => r.status === "por_aprobar"), ...rows.filter((r) => r.status !== "por_aprobar")];
  return (
    <div>
      <PageHeader title="Propuestas" subtitle="Se crean desde la ficha del lead." />
      <Tabs tipo="servicios" isAdmin={isAdmin} />
      {sorted.length === 0 ? <Empty text="Sin propuestas de servicios." /> : (
        <table className="data">
          <thead><tr><th>Número</th><th>Cliente</th><th>Estado</th><th>Al mes</th><th>Una sola vez</th></tr></thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/servicios/${r.id}`} className="text-brand hover:underline">{r.number}</Link></td>
                <td>{r.lead.company ?? r.lead.contactName}<div className="text-xs text-muted">{r.lead.ownerName}</div></td>
                <td><Pill value={r.status} label={copy.servicios.estado[r.status]} /></td>
                <td>{usd(r.mrcTotal)}</td>
                <td>{usd(r.nrcTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default async function PropuestasPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const session = await auth();
  const isAdmin = (session?.roles ?? []).includes("admin");
  if (one(sp["tipo"]) !== "proyectos") return <ServicesTab isAdmin={isAdmin} />;
  const status = PROPOSAL_STATUS[one(sp["status"])] ? one(sp["status"]) : "";
  const res = await apiResult<Row[]>("ventas", `/proposals${qs({ status, limit: 200 })}`);
  return (
    <div>
      <PageHeader title="Propuestas" subtitle="Equipos, licencias e instalaciones. Se crean desde la ficha del lead." />
      <Tabs tipo="proyectos" isAdmin={isAdmin} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/propuestas?tipo=proyectos" className={`pill ${!status ? "bg-brand text-white" : "border border-line bg-white"}`}>Todas</Link>
        {Object.entries(PROPOSAL_STATUS).map(([k, v]) => (
          <Link key={k} href={`/propuestas?tipo=proyectos&status=${k}`} className={`pill ${status === k ? "bg-brand text-white" : "border border-line bg-white"}`}>{v}</Link>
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
