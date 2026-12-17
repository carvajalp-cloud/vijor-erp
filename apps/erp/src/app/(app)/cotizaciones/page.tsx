import { buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { QUOTE_KIND, QUOTE_STATUS, dateTime, money } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";

interface Quote {
  request?: Record<string, unknown> | null;
  id: string; number: string; status: string; monthlyTotal: string; total: string; validUntil: string; createdAt: string;
  lead: { id: string; contactName: string; company: string | null };
  /** A1 (§3.12): plan quote or the automatic one-time quote of a billable extra visit. */
  kind?: "plan" | "visita_extra" | undefined;
}

const FILTERS = [
  { key: "", label: "Todas" },
  { key: "plan", label: "Productos y equipos" },
  { key: "visita_extra", label: "Visitas adicionales" },
] as const;

export default async function QuotesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const raw = one((await searchParams)["kind"]);
  const kind = raw === "plan" || raw === "visita_extra" ? raw : "";
  // Pablo 17-12 (opción 1): the quote of a services proposal is seen in Propuestas, not here (one document, one place)
  const quotes = (await tryApi<Quote[]>("ventas", `/quotes${qs({ kind: kind || undefined, limit: 200 })}`, [])).filter((q) => !q.request?.["serviceProposalId"]);
  return (
    <div>
      <PageHeader title="Cotizaciones" subtitle="El cliente las acepta en el sitio y el contrato se genera solo. Las visitas adicionales se cotizan solas." actions={<Link href="/cotizaciones/nueva" className={buttonClasses("primary", "sm")} data-testid="new-quote">Cotizar</Link>} />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Tipo de cotización" data-testid="quotes-kind-filter">
        {FILTERS.map((f) => (
          <Link key={f.key} href={f.key ? `/cotizaciones?kind=${f.key}` : "/cotizaciones"} className={buttonClasses(f.key === kind ? "primary" : "ghost", "sm")}>
            {f.label}
          </Link>
        ))}
      </nav>
      {quotes.length === 0 ? <Empty text={kind ? "Ninguna cotización de este tipo." : "Todavía no hay cotizaciones."} /> : (
        <table className="data" data-testid="quotes-table">
          <thead><tr><th>Número</th><th>Tipo</th><th>Lead</th><th>Estado</th><th>Mensualidad</th><th>Primer pago</th><th>Válida hasta</th><th>Creada</th></tr></thead>
          <tbody>
            {quotes.map((q) => (
              <tr key={q.id}>
                <td><Link href={`/cotizaciones/${q.id}`} className="font-medium text-brand hover:underline">{q.number}</Link></td>
                <td>{QUOTE_KIND[q.kind ?? "plan"]}</td>
                <td><Link href={`/leads/${q.lead.id}`} className="hover:underline">{q.lead.company ?? q.lead.contactName}</Link></td>
                <td><Pill value={q.status} label={QUOTE_STATUS[q.status] ?? q.status} /></td>
                <td>{q.kind === "visita_extra" ? "—" : money(q.monthlyTotal)}</td>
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
