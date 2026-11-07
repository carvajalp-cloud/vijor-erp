import { Field, Input } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { Empty, PageHeader, Pill } from "@/components/ui";
import { blockAgendaAction } from "@/lib/actions";
import { tryApi } from "@/lib/api";
import { dateTime } from "@/lib/format";

interface Visit { id: string; kind: string; status: string; address: string; leadId: string | null; scheduledAt: string; slot: { startAt: string; durationMin: number } | null }
interface Slots { technician: { name: string }; durationMin: number; slots: string[] }

export default async function AgendaPage() {
  const [visits, slots] = await Promise.all([tryApi<Visit[]>("mesa", "/visits", []), tryApi<Slots>("mesa", "/agenda/slots", { technician: { name: "—" }, durationMin: 120, slots: [] })]);
  const byDay = new Map<string, string[]>();
  for (const s of slots.slots) {
    const day = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", weekday: "short", day: "2-digit", month: "short" }).format(new Date(s));
    byDay.set(day, [...(byDay.get(day) ?? []), s]);
  }
  return (
    <div className="space-y-8">
      <PageHeader title="Agenda" subtitle={`Técnico: ${slots.technician.name} · visitas de ${slots.durationMin} min`} />
      <section>
        <h2 className="mb-3 text-lg font-bold">Próximas visitas</h2>
        {visits.length === 0 ? <Empty text="Sin visitas programadas." /> : (
          <table className="data"><thead><tr><th>Cuándo</th><th>Tipo</th><th>Dirección</th><th>Estado</th></tr></thead>
            <tbody>{visits.map((v) => (<tr key={v.id}><td>{dateTime(v.scheduledAt)}</td><td>{v.kind}</td><td>{v.address}</td><td><Pill value={v.status === "confirmada" ? "activo" : v.status === "cancelada" ? "cancelado" : "nuevo"} label={v.status} /></td></tr>))}</tbody>
          </table>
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
          <p className="mt-1 text-xs text-muted">Vacaciones, capacitación, un trabajo largo: los horarios dentro del rango dejan de ofrecerse.</p>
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
