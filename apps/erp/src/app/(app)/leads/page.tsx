import { buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { STAGES, dateTime } from "@/lib/format";

interface Lead { id: string; stage: string; contactName: string; company: string | null; phone: string | null; email: string | null; need: string; channel: string; ownerId: string | null; createdAt: string; visitRequests: { status: string; wantedAt: string | null }[] }

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  const { stage } = await searchParams;
  const leads = await tryApi<Lead[]>("ventas", `/leads?limit=200${stage && STAGES[stage] ? `&stage=${stage}` : ""}`, []);
  return (
    <div>
      <PageHeader title="Leads" subtitle="Todo lo que entra por el sitio, WhatsApp, correo o a mano" actions={<Link href="/leads/new" className={buttonClasses("primary", "sm")}>Nuevo lead</Link>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/leads" className={`pill ${!stage ? "bg-brand text-white" : "bg-white text-ink border border-line"}`}>Todos</Link>
        {Object.entries(STAGES).map(([k, v]) => (
          <Link key={k} href={`/leads?stage=${k}`} className={`pill ${stage === k ? "bg-brand text-white" : "bg-white text-ink border border-line"}`}>{v}</Link>
        ))}
      </div>
      {leads.length === 0 ? (
        <Empty text="Sin leads en esta etapa." />
      ) : (
        <table className="data" data-testid="leads-table">
          <thead><tr><th>Contacto</th><th>Empresa</th><th>Necesidad</th><th>Origen</th><th>Etapa</th><th>Visita</th><th>Creado</th></tr></thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id}>
                <td>
                  <Link href={`/leads/${l.id}`} className="font-medium text-brand hover:underline">{l.contactName}</Link>
                  <span className="block text-xs text-muted">{l.phone ?? l.email ?? ""}</span>
                </td>
                <td>{l.company ?? "—"}</td>
                <td>{l.need}</td>
                <td>{l.channel}</td>
                <td><Pill value={l.stage} label={STAGES[l.stage]} /></td>
                <td>{l.visitRequests[0] ? `${l.visitRequests[0].status} ${l.visitRequests[0].wantedAt ? dateTime(l.visitRequests[0].wantedAt) : ""}` : "—"}</td>
                <td>{dateTime(l.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
