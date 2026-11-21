import Link from "next/link";

import { Empty, PageHeader, Pill, ServiceProblem } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { CLAIM_CATEGORY, CLAIM_DISPLAY, TICKET_CHANNEL, claimDisplayLabel, dateTime, dayLabel, dueDateOf } from "@/lib/format";
import type { ClaimCounts, ClaimView } from "@/lib/types";

type Params = Record<string, string | string[] | undefined>;

/** The status filters as big buttons (phone first, no drop-down list). */
const FILTERS: { value: string; label: string }[] = [
  { value: "abiertos", label: "Abiertos" },
  { value: "respondido", label: "Respondidos" },
  { value: "escalado_asep", label: "En la ASEP" },
  { value: "cerrado", label: "Cerrados" },
  { value: "todos", label: "Todos" },
];

/**
 * A2 «Reclamos y derechos del usuario»: customer claims with their traffic light (en plazo / por vencer / vencido). The
 * written answer is due within 10 Panamá business days; it is registered on the ticket («Registrar respuesta escrita»).
 */
export default async function ClaimsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const raw = typeof sp["status"] === "string" ? sp["status"] : "abiertos";
  const status = FILTERS.some((f) => f.value === raw) ? raw : "abiertos";
  const result = await apiResult<{ items: ClaimView[]; counts: ClaimCounts }>("mesa", `/claims${status === "todos" ? "" : `?status=${status}`}`);

  return (
    <div className="space-y-6">
      <PageHeader title="Reclamos de clientes" subtitle="Respuesta escrita en un máximo de 10 días hábiles; si el cliente no queda conforme, puede acudir a la ASEP." />

      {result.ok ? (
        <dl className="grid grid-cols-3 gap-3" data-testid="claims-counts">
          <Count label="Abiertos" value={result.data.counts.abiertos} />
          <Count label="Por vencer" value={result.data.counts.por_vencer} tone="text-amber-700" />
          <Count label="Vencidos" value={result.data.counts.vencido} tone="text-red-700" />
        </dl>
      ) : null}

      <nav aria-label="Filtrar reclamos" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/reclamos?status=${f.value}`}
            aria-current={f.value === status ? "page" : undefined}
            className={`inline-flex min-h-12 items-center rounded-full border px-5 text-sm font-semibold ${f.value === status ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:border-brand"}`}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {!result.ok ? (
        <ServiceProblem what="Mesa de ayuda" status={result.status} />
      ) : result.data.items.length === 0 ? (
        <Empty text="No hay reclamos en esta lista. Un reclamo se registra desde su ticket con «Marcar como reclamo»." />
      ) : (
        <ul className="space-y-3" data-testid="claims-list">
          {result.data.items.map((c) => (
            <li key={c.ticketId}>
              <Link href={`/tickets/${c.ticketId}`} className="block rounded-2xl border border-line bg-white p-4 hover:border-brand" data-testid={`claim-${c.number}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-bold">{c.number}</span>
                  <Pill value={c.display} label={claimDisplayLabel(c.display, c.businessDaysLeft)} />
                </div>
                <p className="mt-1 font-medium">{c.subject}</p>
                <p className="mt-1 text-sm text-muted">
                  {c.company ?? "Sin cliente"} · {CLAIM_CATEGORY[c.category] ?? c.category} · {TICKET_CHANNEL[c.channel] ?? c.channel} · ticket {c.ticketNumber}
                </p>
                <p className="mt-1 text-sm">
                  Recibido {dateTime(c.receivedAt)} · {c.status === "abierto" ? `responder a más tardar el ${dayLabel(dueDateOf(c.dueAt))}` : `${CLAIM_DISPLAY[c.status] ?? c.status}${c.respondedAt ? ` el ${dateTime(c.respondedAt)}${c.answeredOnTime === false ? " (fuera de plazo)" : ""}` : ""}`}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Count({ label, value, tone = "text-brand-dark" }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-xl border border-line bg-white p-3">
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className={`mt-0.5 text-2xl font-extrabold ${tone}`}>{value}</dd>
    </div>
  );
}
