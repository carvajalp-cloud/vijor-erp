import Link from "next/link";

import { ExtraQuotePill } from "@/components/extra-quote-pill";
import { SlaCell } from "@/components/sla";
import { Pill } from "@/components/ui";
import { PRIORITY, TICKET_CHANNEL, TICKET_KIND, TICKET_STATUS, VISIT_KIND, VISIT_STATUS, dateTime, periodLabel } from "@/lib/format";
import type { QuotaView, TicketListItem, VisitView } from "@/lib/types";

/**
 * Tabs of /clientes/[id] (decision 15; Phase 4 adds facturacion; Phase 5 §12.2 adds m365, reportes and bitacora):
 * `?tab=resumen|tickets|equipos|visitas|facturacion|m365|reportes|bitacora`, resumen by default.
 */
export const ACCOUNT_TABS = [
  { key: "resumen", label: "Resumen" },
  { key: "tickets", label: "Tickets" },
  { key: "equipos", label: "Equipos" },
  { key: "visitas", label: "Visitas" },
  { key: "facturacion", label: "Facturación" },
  { key: "m365", label: "Microsoft 365" },
  { key: "reportes", label: "Reportes" },
  { key: "bitacora", label: "Bitácora" },
] as const;
export type AccountTab = (typeof ACCOUNT_TABS)[number]["key"];

export function accountTab(v: string): AccountTab {
  return ACCOUNT_TABS.find((t) => t.key === v)?.key ?? "resumen";
}

export function AccountTabs({ accountId, active }: { accountId: string; active: AccountTab }) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Secciones del cliente" data-testid="account-tabs">
      {ACCOUNT_TABS.map((t) => (
        <Link
          key={t.key}
          href={`/clientes/${accountId}?tab=${t.key}`}
          {...(t.key === active ? { "aria-current": "page" as const } : {})}
          className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${t.key === active ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** The account's tickets as mesa lists them (open first, then SLA risk, priority and age). */
export function AccountTicketsTable({ rows }: { rows: TicketListItem[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="account-tickets">
        <thead>
          <tr><th>Ticket</th><th>Asunto</th><th>Canal</th><th>Tipo</th><th>Prioridad</th><th>Estado</th><th>Responsable</th><th>SLA</th></tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="whitespace-nowrap">
                <Link href={`/tickets/${t.id}`} className="font-medium text-brand hover:underline">{t.number}</Link>
                <span className="block text-xs text-muted">{dateTime(t.openedAt)}</span>
              </td>
              <td>{t.subject}</td>
              <td>{TICKET_CHANNEL[t.channel] ?? t.channel}</td>
              <td>{TICKET_KIND[t.kind] ?? t.kind}</td>
              <td><Pill value={t.priority} label={PRIORITY[t.priority]} /></td>
              <td><Pill value={t.status} label={TICKET_STATUS[t.status]} /></td>
              <td>{t.assignee?.name ?? <span className="text-muted">Sin asignar</span>}</td>
              <td className="min-w-40"><SlaCell sla={t.sla} security={t.security} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Included visits of the month (F6): "N de M visitas usadas este mes · K agendadas". */
export function QuotaSummary({ q }: { q: QuotaView }) {
  return (
    <div data-testid="account-quota">
      <p className="mt-2 text-lg font-bold">
        {q.used} de {q.included} visitas usadas este mes · {q.reserved} agendadas
      </p>
      <p className="text-sm text-muted">
        {periodLabel(q.period)} · {q.available} disponible(s){q.included === 0 ? " · el contrato no incluye visitas en sitio" : ""}
      </p>
      {q.extra > 0 ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Pill value="extra" label="Visitas extra" />
          {q.extra} visita(s) extra este mes: cada una se cotiza al cliente antes de la visita
        </p>
      ) : null}
    </div>
  );
}

export function AccountVisitsTable({ visits }: { visits: VisitView[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="account-visits">
        <thead>
          <tr><th>Cuándo</th><th>Tipo</th><th>Estado</th><th>Ticket</th><th>Técnico</th><th>Llegada</th><th>Salida</th></tr>
        </thead>
        <tbody>
          {visits.map((v) => (
            <tr key={v.id}>
              <td>
                {dateTime(v.scheduledAt)}
                <span className="block text-xs text-muted">{v.address}</span>
              </td>
              <td>{VISIT_KIND[v.kind] ?? v.kind}</td>
              <td>
                <span className="flex flex-wrap gap-1">
                  <Pill value={v.status} label={VISIT_STATUS[v.status] ?? v.status} />
                  <ExtraQuotePill v={v} />
                  {v.sinCheckinAlertedAt && !v.checkinAt ? <Pill value="sin_llegada" label="Sin llegada marcada" /> : null}
                </span>
              </td>
              <td>
                {v.ticketId && v.ticketNumber ? (
                  <Link href={`/tickets/${v.ticketId}`} className="text-brand hover:underline">{v.ticketNumber}</Link>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </td>
              <td>{v.technician?.name ?? "—"}</td>
              <td>{dateTime(v.checkinAt)}</td>
              <td>
                {dateTime(v.checkoutAt)}
                {v.summary ? <span className="block whitespace-pre-wrap text-xs">{v.summary}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
