import { ActionForm } from "@/components/action-form";
import { ExtraQuotePill } from "@/components/extra-quote-pill";
import { Pill } from "@/components/ui";
import { cancelVisitAction, republishExtraVisitAction } from "@/lib/actions";
import { VISIT_KIND, VISIT_STATUS, dateTime } from "@/lib/format";
import type { VisitView } from "@/lib/types";

const cancellable = (v: VisitView) => (v.status === "confirmada" || v.status === "en_camino") && v.kind !== "preventa";
/** mesa re-asks ventas only for a future, still confirmed extra visit that was never quoted (A1 §5.4). */
const quotable = (v: VisitView) =>
  v.billableExtra && (v.extraQuote?.status ?? "pendiente") === "pendiente" && (v.status === "confirmada" || v.status === "en_camino") && new Date(v.scheduledAt).getTime() > Date.now();

/** On-site visits of a ticket (scheduledAt asc) with the quota, extra-visit quote and missing check-in badges. */
export function TicketVisits({ visits, ticketId, canCancel, canQuote }: { visits: VisitView[]; ticketId: string; canCancel: boolean; canQuote: boolean }) {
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
                  <ExtraQuotePill v={v} />
                  {v.sinCheckinAlertedAt && !v.checkinAt ? <Pill value="sin_llegada" label="Sin llegada marcada" /> : null}
                </div>
                {v.billableExtra && v.extraQuote?.status === "enviada" && v.extraQuote.validUntil ? (
                  <span className="mt-1 block text-xs text-muted">Aceptación hasta {dateTime(v.extraQuote.validUntil)}</span>
                ) : null}
                {canQuote && quotable(v) ? (
                  <ActionForm action={republishExtraVisitAction} submitLabel="Cotizar visita extra" variant="secondary">
                    <input type="hidden" name="visitId" value={v.id} />
                    <input type="hidden" name="ticketId" value={ticketId} />
                  </ActionForm>
                ) : null}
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
              <td>
                {v.photos.length === 0 ? "—" : `${v.photos.length} foto${v.photos.length === 1 ? "" : "s"}`}
                {v.status === "hecha" ? (
                  <a href={`/visitas/${v.id}/formulario`} target="_blank" rel="noopener" className="mt-1 block text-xs text-brand hover:underline">
                    Formulario de atención (PDF)
                  </a>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
