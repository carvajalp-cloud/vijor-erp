import { Pill } from "@/components/ui";
import { SLA_STATE, businessMinutes, dateTime, securityListLabel, shortTime } from "@/lib/format";
import type { SlaSummary, TicketListItem } from "@/lib/types";

/** Every number here comes from mesa (slaDisplay): the ERP never does business-hours math. */
function firedLevels(sla: SlaSummary): number[] {
  return sla.escalations.filter((e) => e.firedAt !== null).map((e) => e.level);
}

/** Compact SLA cell of the queue: state, due time / remaining business minutes and the escalation badges. */
export function SlaCell({ sla, security }: { sla: SlaSummary; security?: TicketListItem["security"] }) {
  const fired = firedLevels(sla);
  const running = sla.state === "en_curso" || sla.state === "en_riesgo";
  // A1 (§5.8): the 72-hour clock of a confirmed security incident, as mesa computes it
  const securityLabel = security ? securityListLabel(security.display, security.hoursLeft) : null;
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="sla-cell">
      {security && securityLabel ? <Pill value={security.display} label={securityLabel} /> : null}
      <Pill value={sla.state} label={SLA_STATE[sla.state] ?? sla.state} />
      {fired.length > 0 ? <Pill value="en_riesgo" label={`Escalado ${fired.join("/")}`} /> : null}
      {sla.breached.sitio ? <Pill value="incumplido" label="Sitio vencido" /> : null}
      {sla.simulated ? <Pill value="simulado" label="simulado" /> : null}
      {running && sla.responseDueAt ? <span className="block w-full text-xs text-muted">vence {shortTime(sla.responseDueAt)}</span> : null}
      {running && sla.remainingBusinessMin !== null ? <span className="block w-full text-xs text-muted">quedan {businessMinutes(sla.remainingBusinessMin)}</span> : null}
      {sla.state === "incumplido" && sla.breached.respuesta ? <span className="block w-full text-xs text-red-700">venció {shortTime(sla.breached.respuesta)}</span> : null}
      {sla.state === "cumplido" && sla.firstResponseAt ? <span className="block w-full text-xs text-muted">respondido {shortTime(sla.firstResponseAt)}</span> : null}
    </div>
  );
}

/** Full SLA box of the ticket detail. */
export function SlaBox({ sla }: { sla: SlaSummary }) {
  const rows: { label: string; value: string }[] = [];
  if (sla.exempt) rows.push({ label: "Política", value: "Sin SLA (mantenimiento planificado o prueba)" });
  else rows.push({ label: "Política", value: sla.policyCode ?? "—" });
  if (sla.clockStartsAt) rows.push({ label: "Reloj desde", value: dateTime(sla.clockStartsAt) });
  if (sla.firstResponseAt) rows.push({ label: "Primera respuesta", value: dateTime(sla.firstResponseAt) });
  else if (sla.responseDueAt) rows.push({ label: "Responder antes de", value: dateTime(sla.responseDueAt) });
  if (sla.remainingBusinessMin !== null) rows.push({ label: "Tiempo restante", value: businessMinutes(sla.remainingBusinessMin) });
  if (!sla.exempt) rows.push({ label: "Tiempo hábil transcurrido", value: businessMinutes(sla.elapsedBusinessMin) });
  if (sla.paused) rows.push({ label: "Pausa", value: "Reloj en pausa: esperando al cliente" });
  if (sla.pausedMinutes > 0) rows.push({ label: "Tiempo en pausa", value: businessMinutes(sla.pausedMinutes) });
  if (sla.onsiteDueAt) rows.push({ label: "En sitio a más tardar", value: `${dateTime(sla.onsiteDueAt)}${sla.onsiteDeferredByCustomer ? " (fecha pedida por el cliente)" : ""}` });
  if (sla.breached.respuesta) rows.push({ label: "Respuesta incumplida", value: dateTime(sla.breached.respuesta) });
  if (sla.breached.sitio) rows.push({ label: "Visita en sitio incumplida", value: dateTime(sla.breached.sitio) });
  return (
    <div data-testid="sla-box">
      <div className="mt-2 flex flex-wrap gap-1">
        <Pill value={sla.state} label={SLA_STATE[sla.state] ?? sla.state} />
        {sla.breached.sitio ? <Pill value="incumplido" label="Sitio vencido" /> : null}
        {sla.simulated ? <Pill value="simulado" label="simulado" /> : null}
      </div>
      <dl className="mt-3 space-y-1 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-3">
            <dt className="text-muted">{r.label}</dt>
            <dd className="text-right">{r.value}</dd>
          </div>
        ))}
      </dl>
      {sla.escalations.length > 0 ? (
        <>
          <h3 className="mt-3 text-sm font-semibold">Escalamientos</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {sla.escalations.map((e) => (
              <li key={e.level} className="flex justify-between gap-3">
                <span>{e.level} min hábiles · {dateTime(e.at)}</span>
                {e.firedAt ? <Pill value="en_riesgo" label={`Escalado ${shortTime(e.firedAt)}`} /> : <span className="text-xs text-muted">pendiente</span>}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
