import type { ReactNode } from "react";

import { ClaimCell, CreditCell } from "@/components/monitoreo-tables";
import { Panel, Pill, ServiceProblem } from "@/components/ui";
import type { ApiResult } from "@/lib/api";
import { ALERT_KIND, ALERT_SEVERITY, dateTime } from "@/lib/format";
import type { AlertView, BackupView, LinkIncidentView, TicketDetail } from "@/lib/types";

/** What monitoreo knows about a monitoring ticket, fetched by the page through `apiResult` (never a silent fallback). */
export type MonitoringData =
  | { kind: "alert"; result: ApiResult<AlertView[]> }
  | { kind: "backup"; result: ApiResult<BackupView[]> | null }
  | { kind: "link"; result: ApiResult<LinkIncidentView[]>; thresholdMin: number | null };

const TITLE: Record<MonitoringData["kind"], string> = { alert: "Alerta de monitoreo", backup: "Respaldo", link: "Caída de internet" };

function minutes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return n < 60 ? `${n} min` : `${Math.floor(n / 60)} h ${String(n % 60).padStart(2, "0")} min`;
}

function Alerts({ alerts }: { alerts: AlertView[] }) {
  if (alerts.length === 0) return <p className="mt-2 text-sm text-muted">Monitoreo no tiene una alerta vinculada a este ticket.</p>;
  return (
    <ul className="mt-3 space-y-3 text-sm">
      {alerts.map((a) => (
        <li key={a.id} className="rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Pill value={a.severity} label={ALERT_SEVERITY[a.severity] ?? a.severity} />
            <span className="font-medium">{a.hostname ?? "Equipo sin nombre"}</span>
            {a.resolvedAt ? <Pill value="resuelto" label={`Alerta cerrada ${dateTime(a.resolvedAt)}`} /> : <Pill value="down" label="Alerta abierta" />}
            {a.simulated ? <Pill value="simulado" label="simulado" /> : null}
          </div>
          <p className="mt-1 whitespace-pre-wrap">{a.message}</p>
          <p className="mt-1 text-xs text-muted">Desde {dateTime(a.at)} · {ALERT_KIND[a.kind] ?? a.kind}</p>
        </li>
      ))}
    </ul>
  );
}

function Backups({ backups }: { backups: BackupView[] }) {
  const b = backups[0];
  if (!b) return <p className="mt-2 text-sm text-muted">Monitoreo no tiene datos de respaldo de este equipo.</p>;
  return (
    <dl className="mt-3 space-y-1 text-sm">
      <div className="flex justify-between gap-3"><dt className="text-muted">Equipo</dt><dd>{b.hostname}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-muted">Estado</dt><dd>{b.failing ? <Pill value="down" label="Respaldo fallando" /> : <Pill value="up" label="Respaldo al día" />}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-muted">Último respaldo correcto</dt><dd>{dateTime(b.lastOkAt)}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-muted">Última revisión</dt><dd>{dateTime(b.lastCheckAt)}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-muted">Fallas seguidas</dt><dd>{b.consecutiveFailures}</dd></div>
      {b.detail ? <div className="pt-1"><dt className="text-muted">Detalle</dt><dd className="whitespace-pre-wrap">{b.detail}</dd></div> : null}
    </dl>
  );
}

function Incidents({ incidents, thresholdMin, canEdit, ticketId }: { incidents: LinkIncidentView[]; thresholdMin: number | null; canEdit: boolean; ticketId: string }) {
  if (incidents.length === 0) return <p className="mt-2 text-sm text-muted">Monitoreo no tiene un incidente vinculado a este ticket.</p>;
  return (
    <ul className="mt-3 space-y-2 text-sm">
      {incidents.map((i) => (
        <li key={i.id} className="rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            {i.upAt ? <Pill value="up" label="Enlace recuperado" /> : <Pill value="down" label="Enlace caído" />}
            {i.reopenedCount > 0 ? <Pill value="warning" label={`Reabierto ${i.reopenedCount} vez/veces`} /> : null}
          </div>
          <p className="mt-1">Caído desde {dateTime(i.downAt)} (detectado {dateTime(i.detectedAt)}){i.upAt ? ` · arriba ${dateTime(i.upAt)}` : ""}</p>
          <p className="text-xs text-muted">Tiempo sin servicio: {i.upAt ? minutes(i.downtimeMin) : "sigue caído"}</p>
          <dl className="mt-2 grid gap-2 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Reclamo del operador</dt>
              <dd><ClaimCell i={i} canEdit={canEdit} ticketId={ticketId} /></dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Crédito</dt>
              <dd><CreditCell i={i} thresholdMin={thresholdMin} /></dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** mesa's own copy of the link incident: shown even when monitoreo is down. */
function LinkSummary({ link }: { link: NonNullable<TicketDetail["link"]> }) {
  return (
    <p className="mt-2 text-sm">
      {link.siteName ? `${link.siteName} · ` : ""}destino {link.target} · caído desde {dateTime(link.downAt)}
      {link.upAt ? ` · recuperado ${dateTime(link.upAt)}` : ""}
      {link.downtimeMin !== undefined ? ` · ${minutes(link.downtimeMin)} sin servicio` : ""}
    </p>
  );
}

function Problem({ status }: { status: number | null }) {
  return (
    <div className="mt-3">
      <ServiceProblem what="Monitoreo" status={status} />
    </div>
  );
}

function Body({ data, canEdit, ticketId }: { data: MonitoringData; canEdit: boolean; ticketId: string }): ReactNode {
  switch (data.kind) {
    case "alert":
      return data.result.ok ? <Alerts alerts={data.result.data} /> : <Problem status={data.result.status} />;
    case "backup":
      if (data.result === null) return <Backups backups={[]} />;
      return data.result.ok ? <Backups backups={data.result.data} /> : <Problem status={data.result.status} />;
    case "link":
      return data.result.ok ? (
        <Incidents incidents={data.result.data} thresholdMin={data.thresholdMin} canEdit={canEdit} ticketId={ticketId} />
      ) : (
        <Problem status={data.result.status} />
      );
  }
}

export function MonitoringPanel({ data, link, ticketId, canEdit }: { data: MonitoringData; link: TicketDetail["link"]; ticketId: string; canEdit: boolean }) {
  return (
    <Panel title={TITLE[data.kind]} testId="ticket-monitoring">
      {data.kind === "link" && link ? <LinkSummary link={link} /> : null}
      <Body data={data} canEdit={canEdit} ticketId={ticketId} />
    </Panel>
  );
}
