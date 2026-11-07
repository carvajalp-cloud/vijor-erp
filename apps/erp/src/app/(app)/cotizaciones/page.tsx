import Link from "next/link";

import { Empty, PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { QUOTE_STATUS, dateTime, money } from "@/lib/format";

interface Quote { id: string; number: string; status: string; monthlyTotal: string; total: string; validUntil: string; createdAt: string; lead: { id: string; contactName: string; company: string | null } }

export default async function QuotesPage() {
  const quotes = await tryApi<Quote[]>("ventas", "/quotes", []);
  return (
    <div>
      <PageHeader title="Cotizaciones" subtitle="Se crean desde el lead; el cliente las acepta en el sitio y el contrato se genera solo" />
      {quotes.length === 0 ? <Empty text="Todavía no hay cotizaciones." /> : (
        <table className="data">
          <thead><tr><th>Número</th><th>Lead</th><th>Estado</th><th>Mensualidad</th><th>Primer pago</th><th>Válida hasta</th><th>Creada</th></tr></thead>
          <tbody>
            {quotes.map((q) => (
              <tr key={q.id}>
                <td><Link href={`/cotizaciones/${q.id}`} className="font-medium text-brand hover:underline">{q.number}</Link></td>
                <td><Link href={`/leads/${q.lead.id}`} className="hover:underline">{q.lead.company ?? q.lead.contactName}</Link></td>
                <td><Pill value={q.status} label={QUOTE_STATUS[q.status]} /></td>
                <td>{money(q.monthlyTotal)}</td>
                <td>{money(q.total)}</td>
                <td>{dateTime(q.validUntil)}</td>
                <td>{dateTime(q.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
