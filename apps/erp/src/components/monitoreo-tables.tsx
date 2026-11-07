import { Checkbox, Field, Input } from "@vijor/ui";
import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { Pill } from "@/components/ui";
import { deactivateLinkMonitorAction, saveCarrierClaimAction, setAgentBillingAction, updateLinkMonitorAction } from "@/lib/actions";
import {
  ALERT_KIND,
  ALERT_SEVERITY,
  CONTRACT_STATUS,
  LINK_STATE,
  MONITORING_TYPE,
  dateTime,
  hoursLabel,
  minutesLabel,
  periodLabel,
  shortTime,
} from "@/lib/format";
import type {
  AgentView,
  AlertView,
  BackupView,
  DeviceCountView,
  LinkIncidentView,
  LinkMonitorView,
  MonitoreoAccountView,
} from "@/lib/types";

/** Every number here comes from monitoreo: the ERP only renders it (no business rule in the UI). */
export type Companies = ReadonlyMap<string, string>;
/**
 * mesa's open tickets by external ref (`link:<incidentId>`, `backup:<agentId>`). monitoreo keeps the first ticket id of
 * an incident or failure episode; after staff closed that ticket, mesa opens the next one with a fresh id and the same
 * ref (F10.3, F11.4), so "Ver ticket" prefers the open ticket and falls back to monitoreo's id.
 */
export type TicketRefs = ReadonlyMap<string, string>;

function Customer({ accountId, company, companies }: { accountId: string | null; company?: string | null | undefined; companies: Companies }) {
  if (!accountId) return <span className="text-muted">Sin cliente</span>;
  return (
    <Link href={`/clientes/${accountId}`} className="hover:underline">
      {company ?? companies.get(accountId) ?? "Ver cliente"}
    </Link>
  );
}

function TicketLink({ id }: { id: string | null }) {
  if (!id) return <span className="text-muted">—</span>;
  return (
    <Link href={`/tickets/${id}`} className="text-brand hover:underline">
      Ver ticket
    </Link>
  );
}

const scroll = "mt-3 overflow-x-auto";

export function AccountsOverview({ rows }: { rows: MonitoreoAccountView[] }) {
  return (
    <div className={scroll}>
      <table className="data" data-testid="monitoreo-accounts">
        <thead>
          <tr><th>Cliente</th><th>Estado</th><th>Equipos</th><th>Alertas abiertas</th><th>Monitores de enlace</th><th>Internet sin monitor</th></tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.accountId}>
              <td>
                <Link href={`/monitoreo?accountId=${a.accountId}`} className="font-medium text-brand hover:underline">{a.company}</Link>
              </td>
              <td><Pill value={a.status} label={CONTRACT_STATUS[a.status] ?? a.status} /></td>
              <td>{a.agents}</td>
              <td>{a.openAlerts > 0 ? <Pill value="critical" label={String(a.openAlerts)} /> : 0}</td>
              <td>{a.linkMonitors}</td>
              <td>{a.unmonitoredInternetSites.length > 0 ? a.unmonitoredInternetSites.join(", ") : <span className="text-muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Agents reported by the RMM (or the simulator), with the "Se factura" toggle (N15). */
export function AgentsTable({ rows, companies, showCustomer, canEdit }: { rows: AgentView[]; companies: Companies; showCustomer: boolean; canEdit: boolean }) {
  return (
    <div className={scroll}>
      <table className="data" data-testid="monitoreo-agents">
        <thead>
          <tr><th>Equipo</th>{showCustomer ? <th>Cliente</th> : null}<th>Tipo</th><th>Sistema</th><th>Última conexión</th><th>Se factura</th></tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>
                <span className="font-medium">{a.hostname}</span>
                {a.siteName ? <span className="block text-xs text-muted">{a.siteName}</span> : null}
                {a.serial ? <span className="block text-xs text-muted">Serie {a.serial}</span> : null}
                {a.simulated || a.retiredAt ? (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {a.simulated ? <Pill value="simulado" label="simulado" /> : null}
                    {a.retiredAt ? <Pill value="retirado" label={`Retirado ${dateTime(a.retiredAt)}`} /> : null}
                  </span>
                ) : null}
              </td>
              {showCustomer ? <td><Customer accountId={a.accountId} company={a.company} companies={companies} /></td> : null}
              <td>{a.monitoringType ? (MONITORING_TYPE[a.monitoringType] ?? a.monitoringType) : "—"}</td>
              <td>{a.os ?? "—"}</td>
              <td>{shortTime(a.lastSeenAt)}</td>
              <td>
                <Pill value={a.countedForBilling ? "activo" : "cerrado"} label={a.countedForBilling ? "Sí" : "No"} />
                {canEdit ? (
                  <ActionForm action={setAgentBillingAction} submitLabel={a.countedForBilling ? "No facturar" : "Facturar"} variant="ghost">
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="countedForBilling" value={a.countedForBilling ? "false" : "true"} />
                  </ActionForm>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AlertsTable({ rows, companies, showCustomer, testId }: { rows: AlertView[]; companies: Companies; showCustomer: boolean; testId: string }) {
  return (
    <div className={scroll}>
      <table className="data" data-testid={testId}>
        <thead>
          <tr><th>Desde</th><th>Equipo</th>{showCustomer ? <th>Cliente</th> : null}<th>Severidad</th><th>Alerta</th><th>Ticket</th></tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="whitespace-nowrap">{shortTime(a.at)}</td>
              <td>{a.hostname ?? <span className="text-muted">Equipo desconocido</span>}</td>
              {showCustomer ? <td><Customer accountId={a.accountId} companies={companies} /></td> : null}
              <td>
                <span className="flex flex-wrap gap-1">
                  <Pill value={a.severity} label={ALERT_SEVERITY[a.severity] ?? a.severity} />
                  {a.simulated ? <Pill value="simulado" label="simulado" /> : null}
                </span>
              </td>
              <td>
                <span className="block whitespace-pre-wrap break-words">{a.message}</span>
                <span className="block text-xs text-muted">{ALERT_KIND[a.kind] ?? a.kind}</span>
              </td>
              <td><TicketLink id={a.ticketRef} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BackupsTable({ rows, companies, showCustomer, refs }: { rows: BackupView[]; companies: Companies; showCustomer: boolean; refs: TicketRefs }) {
  return (
    <div className={scroll}>
      <table className="data" data-testid="monitoreo-backups">
        <thead>
          <tr><th>Equipo</th>{showCustomer ? <th>Cliente</th> : null}<th>Estado</th><th>Último correcto</th><th>Última revisión</th><th>Fallas seguidas</th><th>Ticket</th></tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.agentId}>
              <td>
                <span className="font-medium">{b.hostname}</span>
                {b.detail ? <span className="block whitespace-pre-wrap text-xs text-muted">{b.detail}</span> : null}
              </td>
              {showCustomer ? <td><Customer accountId={b.accountId} companies={companies} /></td> : null}
              <td>{b.failing ? <Pill value="down" label="Fallando" /> : <Pill value="up" label="Al día" />}</td>
              <td>{dateTime(b.lastOkAt)}</td>
              <td>{dateTime(b.lastCheckAt)}</td>
              <td>{b.consecutiveFailures}</td>
              {/* the open ticket of the agent's backup ref even once the backup is healthy again: it is never auto-resolved (decision 17) */}
              <td><TicketLink id={refs.get(`backup:${b.agentId}`) ?? b.failureTicketRef} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Carrier({ c, accountRef }: { c: LinkMonitorView["carrier"]; accountRef: string | null }) {
  const extra = [c.email, c.phone, c.circuitId ? `circuito ${c.circuitId}` : null, accountRef ? `cuenta ${accountRef}` : null].filter(Boolean).join(" · ");
  if (!c.name && !extra) return <span className="text-muted">—</span>;
  return (
    <>
      <span className="block">{c.name ?? "Operador sin nombre"}</span>
      {extra ? <span className="block text-xs text-muted">{extra}</span> : null}
    </>
  );
}

/**
 * Link monitors with their probe state; admin/coordinador edit target and active per row (F11). monitoreo also lists the
 * inactive ones (after the active): they show "Inactivo" with their last known state and a "Reactivar" button.
 */
export function MonitorsTable({
  rows,
  companies,
  showCustomer,
  canEdit,
  refs,
}: {
  rows: LinkMonitorView[];
  companies: Companies;
  showCustomer: boolean;
  canEdit: boolean;
  refs: TicketRefs;
}) {
  return (
    <div className={scroll}>
      <table className="data" data-testid="monitoreo-links">
        <thead>
          <tr><th>Sede</th><th>Destino</th><th>Estado</th><th>Fallas seguidas</th><th>Último sondeo</th><th>Error</th><th>Operador</th></tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td>
                <span className="font-medium">{m.siteName}</span>
                {showCustomer ? <span className="block text-xs"><Customer accountId={m.accountId} companies={companies} /></span> : null}
              </td>
              <td className="max-w-56">
                <span className="block break-all">{m.target}</span>
                <span className="block text-xs text-muted">{m.method} · cada {m.intervalSec} s</span>
                {canEdit ? (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs font-medium text-brand">Editar</summary>
                    <ActionForm action={updateLinkMonitorAction} submitLabel="Guardar" variant="secondary" className="mt-2 space-y-2" resetOnSuccess={false}>
                      <input type="hidden" name="id" value={m.id} />
                      <Field label="Destino" htmlFor={`lm-target-${m.id}`}>
                        <Input id={`lm-target-${m.id}`} name="target" defaultValue={m.target} required minLength={3} maxLength={500} />
                      </Field>
                      <Field label="Cuenta o número de servicio del cliente con el operador" htmlFor={`lm-account-${m.id}`}>
                        <Input id={`lm-account-${m.id}`} name="carrierAccountRef" defaultValue={m.carrierAccountRef ?? ""} maxLength={120} />
                      </Field>
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox name="active" defaultChecked={m.active} className="mt-0" />
                        Activo
                      </label>
                    </ActionForm>
                    {m.active ? (
                      <ActionForm action={deactivateLinkMonitorAction} submitLabel="Desactivar" variant="ghost" confirm="¿Desactivar este monitor? Deja de sondearse.">
                        <input type="hidden" name="id" value={m.id} />
                      </ActionForm>
                    ) : null}
                  </details>
                ) : null}
              </td>
              <td>
                {m.active ? (
                  <Pill value={m.status} label={LINK_STATE[m.status] ?? m.status} />
                ) : (
                  <>
                    <Pill value="cerrado" label="Inactivo" />
                    <span className="mt-1 block text-xs text-muted">no se sondea · último estado: {LINK_STATE[m.status] ?? m.status}</span>
                    {canEdit ? (
                      <ActionForm action={updateLinkMonitorAction} submitLabel="Reactivar" variant="ghost">
                        <input type="hidden" name="id" value={m.id} />
                        <input type="hidden" name="active" value="on" />
                      </ActionForm>
                    ) : null}
                  </>
                )}
                {m.openIncident ? (
                  <span className="mt-1 block text-xs">
                    caído desde {shortTime(m.openIncident.downAt)} · <TicketLink id={refs.get(`link:${m.openIncident.id}`) ?? m.openIncident.ticketRef} />
                  </span>
                ) : null}
              </td>
              <td>{m.consecutiveFailures} de {m.failureThreshold}</td>
              <td className="whitespace-nowrap">
                {shortTime(m.lastProbeAt)}
                {m.lastLatencyMs !== null ? <span className="block text-xs text-muted">{m.lastLatencyMs} ms</span> : null}
              </td>
              <td className="max-w-48 break-words text-xs">{m.lastError ?? <span className="text-muted">—</span>}</td>
              <td><Carrier c={m.carrier} accountRef={m.carrierAccountRef ?? null} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Crédito" (A1 D30): monitoreo asks the carrier for the credit at the recovery of an outage over the threshold. */
export function CreditCell({ i, thresholdMin }: { i: LinkIncidentView; thresholdMin: number | null }) {
  if (i.creditClaimRequestedAt) return <span>Solicitado el {dateTime(i.creditClaimRequestedAt)}</span>;
  if (i.upAt && thresholdMin !== null && (i.downtimeMin ?? 0) <= thresholdMin) {
    return <span className="text-muted">No aplica (menos de {hoursLabel(thresholdMin)})</span>;
  }
  return <span className="text-muted">—</span>;
}

/** "Reclamo del operador" (A1 D30): the claim number staff type from the carrier's reply; R2 edit it inline. */
export function ClaimCell({ i, canEdit, ticketId }: { i: LinkIncidentView; canEdit: boolean; ticketId?: string | undefined }) {
  const current = i.carrierClaimNumber ?? null;
  if (!canEdit) return current ? <span>{current}</span> : <span className="text-muted">—</span>;
  return (
    <ActionForm action={saveCarrierClaimAction} submitLabel="Guardar" variant="secondary" className="min-w-44" resetOnSuccess={false}>
      <input type="hidden" name="id" value={i.id} />
      {ticketId ? <input type="hidden" name="ticketId" value={ticketId} /> : null}
      <Field label="Número de reclamo" htmlFor={`claim-${i.id}`}>
        <Input id={`claim-${i.id}`} name="carrierClaimNumber" maxLength={80} defaultValue={current ?? ""} />
      </Field>
      {i.carrierClaimNumberAt ? <span className="mt-1 block text-xs text-muted">guardado {shortTime(i.carrierClaimNumberAt)}</span> : null}
    </ActionForm>
  );
}

export function IncidentsTable({
  rows,
  siteNames,
  companies,
  showCustomer,
  refs,
  canEdit,
  thresholdMin,
}: {
  rows: LinkIncidentView[];
  siteNames: ReadonlyMap<string, string>;
  companies: Companies;
  showCustomer: boolean;
  refs: TicketRefs;
  canEdit: boolean;
  thresholdMin: number | null;
}) {
  return (
    <div className={scroll}>
      <table className="data" data-testid="monitoreo-incidents">
        <thead>
          <tr><th>Sede</th><th>Caído desde</th><th>Detectado</th><th>Recuperado</th><th>Sin servicio</th><th>Reclamo del operador</th><th>Crédito</th><th>Ticket</th></tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.id}>
              <td>
                {siteNames.get(i.monitorId) ?? "Sede"}
                {showCustomer ? <span className="block text-xs"><Customer accountId={i.accountId} companies={companies} /></span> : null}
                {i.reopenedCount > 0 ? <span className="mt-1 block"><Pill value="warning" label={`Reabierto ${i.reopenedCount} vez/veces`} /></span> : null}
              </td>
              <td>{dateTime(i.downAt)}</td>
              <td>{dateTime(i.detectedAt)}</td>
              <td>{i.upAt ? dateTime(i.upAt) : <Pill value="down" label="Sigue caído" />}</td>
              <td>{i.upAt ? minutesLabel(i.downtimeMin) : "—"}</td>
              <td><ClaimCell i={i} canEdit={canEdit} /></td>
              <td><CreditCell i={i} thresholdMin={thresholdMin} /></td>
              <td><TicketLink id={refs.get(`link:${i.id}`) ?? i.ticketRef} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Monthly device counts (F12): what clientes receives to adjust the billed users. */
export function CountsTable({ rows, companies }: { rows: DeviceCountView[]; companies: Companies }) {
  return (
    <div className={scroll}>
      <table className="data" data-testid="monitoreo-counts">
        <thead>
          <tr><th>Cliente</th><th>Período</th><th>Equipos contados</th><th>Ventana hasta</th><th>Calculado</th></tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={`${c.accountId}-${c.period}`}>
              <td><Customer accountId={c.accountId} companies={companies} /></td>
              <td>{periodLabel(c.period)}</td>
              <td>
                <span className="font-bold">{c.count}</span>
                {c.agents.length > 0 ? (
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-brand">Ver equipos</summary>
                    <ul className="mt-1 space-y-0.5">
                      {c.agents.map((a) => (
                        <li key={a.agentId}>
                          {a.hostname} · {shortTime(a.lastSeenAt)}
                          {a.countedForBilling ? "" : " · no se factura"}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </td>
              <td>{dateTime(c.windowEnd)}</td>
              <td>{dateTime(c.computedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
