import { ActionForm } from "@/components/action-form";
import { Pill } from "@/components/ui";
import { cancelVisitAction } from "@/lib/actions";
import { VISIT_KIND, VISIT_STATUS, dateTime } from "@/lib/format";
import type { VisitView } from "@/lib/types";

const cancellable = (v: VisitView) => (v.status === "confirmada" || v.status === "en_camino") && v.kind !== "preventa";

/** On-site visits of a ticket (scheduledAt asc) with the quota and missing check-in badges. */
export function TicketVisits({ visits, ticketId, canCancel }: { visits: VisitView[]; ticketId: string; canCancel: boolean }) {
  if (visits.length === 0) return <p className="mt-2 text-sm text-muted">Sin visitas en sitio para este ticket.</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="ticket-visits">
        <thead>
          <tr><th>Cuándo</th><th>Tipo</th><th>Estado</th><th>Llegada</th><th>Salida</th><th>Fotos</th></tr>
        </thead>
        <tbody>
          {visits.map((v) => (
            <tr key={v.id}>
              <td>
                {dateTime(v.scheduledAt)}
                <span className="block text-xs text-muted">{v.address}</span>
                {v.technician ? <span className="block text-xs text-muted">{v.technician.name}</span> : null}
              </td>
              <td>{VISIT_KIND[v.kind] ?? v.kind}</td>
              <td>
                <div className="flex flex-wrap gap-1">
                  <Pill value={v.status} label={VISIT_STATUS[v.status]} />
                  {v.billableExtra ? <Pill value="extra" label="Visita extra: cotizar" /> : null}
                  {v.sinCheckinAlertedAt && !v.checkinAt ? <Pill value="sin_llegada" label="Sin llegada marcada" /> : null}
                </div>
                {canCancel && cancellable(v) ? (
                  <ActionForm action={cancelVisitAction} submitLabel="Cancelar visita" variant="ghost" confirm="¿Cancelar esta visita? El horario queda libre otra vez.">
                    <input type="hidden" name="visitId" value={v.id} />
                    <input type="hidden" name="ticketId" value={ticketId} />
                  </ActionForm>
                ) : null}
              </td>
              <td>{dateTime(v.checkinAt)}</td>
              <td>
                {dateTime(v.checkoutAt)}
                {v.summary ? <span className="block whitespace-pre-wrap text-xs">{v.summary}</span> : null}
              </td>
              <td>{v.photos.length === 0 ? "—" : `${v.photos.length} foto${v.photos.length === 1 ? "" : "s"}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
