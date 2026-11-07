import { Field, Input } from "@vijor/ui";
import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { ExtraQuotePill } from "@/components/extra-quote-pill";
import { Banner, Empty, PageHeader, Pill, ServiceProblem } from "@/components/ui";
import { blockAgendaAction } from "@/lib/actions";
import { apiResult, tryApi } from "@/lib/api";
import { VISIT_KIND, VISIT_STATUS, dateTime, dayLabel, panamaDayStart } from "@/lib/format";
import { qs } from "@/lib/params";
import type { CalendarView, VisitView } from "@/lib/types";

interface Slots { technician: { name: string }; durationMin: number; slots: string[] }

function Who({ v }: { v: VisitView }) {
  if (v.accountId) {
    return <Link href={`/clientes/${v.accountId}?tab=visitas`} className="hover:underline">{v.company ?? "Cliente"}</Link>;
  }
  if (v.leadId) return <Link href={`/leads/${v.leadId}`} className="hover:underline">Prospecto</Link>;
  return <span className="text-muted">—</span>;
}

export default async function AgendaPage() {
  // From 00:00 Panamá of today (mesa keeps its default `to` = from + 30 d). mesa's default `from` is now, which would
  // drop today's visits as soon as they start: en sitio, hecha, and those flagged "Sin llegada marcada" 15 min after
  // their start time (F5.8), so that badge could never show here.
  const [visits, slots, calendar] = await Promise.all([
    apiResult<VisitView[]>("mesa", `/visits${qs({ from: panamaDayStart().toISOString() })}`),
    tryApi<Slots>("mesa", "/agenda/slots", { technician: { name: "—" }, durationMin: 120, slots: [] }),
    tryApi<CalendarView | null>("mesa", "/calendar", null),
  ]);
  const byDay = new Map<string, string[]>();
  for (const s of slots.slots) {
    const day = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", weekday: "short", day: "2-digit", month: "short" }).format(new Date(s));
    byDay.set(day, [...(byDay.get(day) ?? []), s]);
  }
  return (
    <div className="space-y-8">
      <PageHeader title="Agenda" subtitle={`Técnico: ${slots.technician.name} · visitas de ${slots.durationMin} min`} />
      {calendar?.holidayWarning ? (
        <Banner tone="warning" testId="holiday-warning">
          {calendar.holidaysUntil ? `La lista de feriados termina el ${dayLabel(calendar.holidaysUntil)}.` : "La lista de feriados está vacía."} Agrega los
          feriados que siguen para que el SLA y la agenda no cuenten esos días como hábiles.
        </Banner>
      ) : null}
      <section>
        <h2 className="mb-3 text-lg font-bold">Visitas de hoy y próximas</h2>
        {!visits.ok ? (
          <ServiceProblem what="Agenda" status={visits.status} />
        ) : visits.data.length === 0 ? (
          <Empty text="Sin visitas hoy ni programadas." />
        ) : (
          <div className="overflow-x-auto">
            <table className="data" data-testid="agenda-visits">
              <thead>
                <tr><th>Cuándo</th><th>Tipo</th><th>Cliente</th><th>Técnico</th><th>Ticket</th><th>Estado</th></tr>
              </thead>
              <tbody>
                {visits.data.map((v) => (
                  <tr key={v.id}>
                    <td className="whitespace-nowrap">{dateTime(v.scheduledAt)}</td>
                    <td>{VISIT_KIND[v.kind] ?? v.kind}</td>
                    <td>
                      <Who v={v} />
                      <span className="block text-xs text-muted">{v.address}</span>
                    </td>
                    <td>{v.technician?.name ?? "—"}</td>
                    <td>
                      {v.ticketId && v.ticketNumber ? (
                        <Link href={`/tickets/${v.ticketId}`} className="text-brand hover:underline">{v.ticketNumber}</Link>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td>
                      <span className="flex flex-wrap gap-1">
                        <Pill value={v.status} label={VISIT_STATUS[v.status] ?? v.status} />
                        {v.sinCheckinAlertedAt && !v.checkinAt ? <Pill value="sin_llegada" label="Sin llegada marcada" /> : null}
                        <ExtraQuotePill v={v} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <h2 className="mb-3 text-lg font-bold">Horarios libres (lo que ve el sitio)</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[...byDay.entries()].map(([day, list]) => (
              <div key={day} className="rounded-xl border border-line bg-white p-3 text-sm"><p className="font-semibold capitalize">{day}</p><p className="text-muted">{list.map((s) => new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", hour: "numeric", minute: "2-digit" }).format(new Date(s))).join(" · ")}</p></div>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-white p-5">
          <h2 className="font-bold">Bloquear horarios</h2>
          <p className="mt-1 text-xs text-muted">Vacaciones, capacitación, un trabajo largo: los horarios dentro del rango dejan de ofrecerse. Hora de Panamá.</p>
          <ActionForm action={blockAgendaAction} submitLabel="Bloquear" className="mt-3 space-y-3">
            <Field label="Desde" htmlFor="from"><Input id="from" name="from" type="datetime-local" required /></Field>
            <Field label="Hasta" htmlFor="to"><Input id="to" name="to" type="datetime-local" required /></Field>
            <Field label="Nota" htmlFor="note"><Input id="note" name="note" placeholder="opcional" /></Field>
          </ActionForm>
        </div>
      </section>
    </div>
  );
}
