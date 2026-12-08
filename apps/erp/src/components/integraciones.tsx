import { Field, Input, Select, Textarea } from "@vijor/ui";
import Link from "next/link";
import type { ReactNode } from "react";

import { ActionForm } from "@/components/action-form";
import { Panel, Pill } from "@/components/ui";
import { netopsSimAction, pushCustomerAction, retryDeliveryAction } from "@/lib/actions";
import { type ControlsView, NETOPS_CONTROL_LABEL } from "@/lib/flags";
import {
  DELIVERY_STATUS,
  DELIVERY_TONE,
  NETOPS_CUSTOMER_STATUS,
  NETOPS_EVENT,
  NETOPS_KIND,
  NETOPS_SEVERITY,
  NETOPS_SOURCE,
  SYNC_STATUS,
  dateTime,
  periodLabel,
} from "@/lib/format";
import type { CustomerSyncView, DeliveryView } from "@/lib/types";

/** Phase 8 (CONTRACT §9.1): the tables and the dev panel of /integraciones. Every row comes from integraciones. */

export interface ControlRow {
  key: string;
  label: string;
  reported: boolean;
  active: boolean;
  real: boolean;
  since: string | null;
}

/** The nine control keys of CONTRACT §3.5 first (reported or not), then any other key NetOps reports. */
export function controlRows(view: ControlsView): ControlRow[] {
  const byKey = new Map(view.controls.map((c) => [c.key, c]));
  const known = Object.keys(NETOPS_CONTROL_LABEL);
  const keys = [...known, ...view.controls.map((c) => c.key).filter((k) => !known.includes(k))];
  return keys.map((key) => {
    const c = byKey.get(key);
    return { key, label: c?.label || NETOPS_CONTROL_LABEL[key] || key, reported: Boolean(c), active: c?.active ?? false, real: c?.real ?? false, since: c?.since ?? null };
  });
}

/** "Controles que reporta NetOps": what the promise locks of the catalogue read (§6.12). */
export function ControlsTable({ view }: { view: ControlsView }) {
  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="controls-state">
        {view.reportedAt === null ? (
          <Pill value="pendiente" label="Sin reporte" />
        ) : view.stale ? (
          <Pill value="vencido" label="Reporte vencido" />
        ) : (
          <Pill value="resuelto" label="Reporte al día" />
        )}
        <span className="text-muted">
          {view.reportedAt ? `Último reporte ${dateTime(view.reportedAt)}${view.source ? ` (${NETOPS_SOURCE[view.source] ?? view.source})` : ""}` : "Vijor NetOps todavía no ha reportado sus controles."}
        </span>
        {view.unmonitoredInternetSites > 0 ? <Pill value="warning" label={`${view.unmonitoredInternetSites} sede(s) con internet sin monitoreo`} /> : null}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="data" data-testid="controls-table">
          <thead>
            <tr><th>Control</th><th>Activo</th><th>Real</th><th>Desde</th></tr>
          </thead>
          <tbody>
            {controlRows(view).map((c) => (
              <tr key={c.key} data-testid={`control-${c.key}`}>
                <td>
                  <span className="font-medium">{c.label}</span>
                  <span className="block font-mono text-xs text-muted">{c.key}</span>
                </td>
                <td>{c.reported ? <Pill value={c.active ? "resuelto" : "cerrado"} label={c.active ? "Sí" : "No"} /> : <span className="text-muted">Sin reporte</span>}</td>
                <td>{c.reported ? (c.real ? "Sí" : "No (simulado)") : "—"}</td>
                <td>{c.since ? dateTime(c.since) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** "Clientes enviados": the snapshot of each account pushed to NetOps (§3.3); "Reenviar" for admin. */
export function CustomersTable({ rows, isAdmin }: { rows: CustomerSyncView[]; isAdmin: boolean }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="customers-table">
        <thead>
          <tr><th>Cliente</th><th>Estado en NetOps</th><th>Envío</th><th>Enviado</th><th>Intentos</th><th>Último error</th>{isAdmin ? <th /> : null}</tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.accountId}>
              <td><Link href={`/clientes/${c.accountId}`} className="font-medium text-brand hover:underline">{c.company}</Link></td>
              <td>{NETOPS_CUSTOMER_STATUS[c.netopsStatus] ?? c.netopsStatus}</td>
              <td><Pill value={DELIVERY_TONE[c.status] ?? c.status} label={SYNC_STATUS[c.status] ?? c.status} /></td>
              <td>{dateTime(c.pushedAt)}</td>
              <td>{c.attempts}{c.nextAttemptAt && c.status !== "enviado" ? <span className="block text-xs text-muted">próximo {dateTime(c.nextAttemptAt)}</span> : null}</td>
              <td className="max-w-64 break-words text-xs">{c.lastError ?? "—"}</td>
              {isAdmin ? (
                <td>
                  <ActionForm action={pushCustomerAction} submitLabel="Reenviar" variant="ghost">
                    <input type="hidden" name="accountId" value={c.accountId} />
                  </ActionForm>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const RETRYABLE: readonly string[] = ["pendiente", "descartado", "rechazado"];

/** "Entregas recientes": the webhook deliveries received from NetOps (no payload); "Reintentar" for admin. */
export function DeliveriesTable({ rows, isAdmin }: { rows: DeliveryView[]; isAdmin: boolean }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="deliveries-table">
        <thead>
          <tr><th>Evento</th><th>Estado</th><th>Resultado</th><th>Recibida</th><th>Intentos</th>{isAdmin ? <th /> : null}</tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id}>
              <td>
                <span className="font-medium">{NETOPS_EVENT[d.event] ?? d.event}</span>
                <span className="block font-mono text-xs text-muted">{d.event}</span>
              </td>
              <td><Pill value={DELIVERY_TONE[d.status] ?? d.status} label={DELIVERY_STATUS[d.status] ?? d.status} /></td>
              <td className="max-w-64 break-words text-xs">{[d.outcome, d.lastError].filter(Boolean).join(" · ") || "—"}</td>
              <td>{dateTime(d.receivedAt)}</td>
              <td>{d.attempts}{d.nextAttemptAt && d.status === "pendiente" ? <span className="block text-xs text-muted">próximo {dateTime(d.nextAttemptAt)}</span> : null}</td>
              {isAdmin ? (
                <td>
                  {RETRYABLE.includes(d.status) ? (
                    <ActionForm action={retryDeliveryAction} submitLabel="Reintentar" variant="ghost">
                      <input type="hidden" name="id" value={d.id} />
                    </ActionForm>
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SimBlock({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <section className="rounded-lg border border-line p-3" data-testid={testId}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function AccountSelect({ id, accounts }: { id: string; accounts: { id: string; company: string }[] }) {
  return (
    <Field label="Cliente" htmlFor={id}>
      <Select id={id} name="accountId" required defaultValue="">
        <option value="" disabled>
          Elige un cliente
        </option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>{a.company}</option>
        ))}
      </Select>
    </Field>
  );
}

export interface OpenNetopsTicket {
  externalId: string;
  number: string;
  subject: string;
}

/**
 * Dev panel (only when integraciones `/status.devTools`): plays Vijor NetOps through `/dev/netops/*`, which signs each
 * delivery with the webhook secret and ingests it like the real webhook. Everything it creates is marked simulated.
 */
export function NetopsDevPanel({
  accounts,
  openTickets,
  previousPeriod,
  controls,
}: {
  accounts: { id: string; company: string }[];
  openTickets: OpenNetopsTicket[];
  previousPeriod: string;
  controls: ControlsView | null;
}) {
  const active = new Set((controls?.controls ?? []).filter((c) => c.active).map((c) => c.key));
  return (
    <Panel title="Simulador de Vijor NetOps (solo desarrollo)" testId="netops-dev" className="border-dashed">
      <p className="mt-1 text-xs text-muted">Existe solo en desarrollo y pruebas, con la integración en modo simulado. Cada aviso pasa por la misma entrada firmada que usará NetOps.</p>
      {accounts.length === 0 ? <p className="mt-2 text-sm text-muted">No hay clientes activos para simular.</p> : null}
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <SimBlock title="Crear aviso técnico de prueba" testId="sim-ticket">
          <ActionForm action={netopsSimAction} submitLabel="Enviar aviso" variant="secondary" className="mt-2 space-y-2">
            <input type="hidden" name="kind" value="ticket" />
            <AccountSelect id="sim-ticket-account" accounts={accounts} />
            <div className="grid grid-cols-2 gap-2">
              <Field label="Tipo de aviso" htmlFor="sim-ticket-kind">
                <Select id="sim-ticket-kind" name="ticketKind" defaultValue="device_alert">
                  {Object.entries(NETOPS_KIND).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Severidad" htmlFor="sim-ticket-severity">
                <Select id="sim-ticket-severity" name="severity" defaultValue="critical">
                  {Object.entries(NETOPS_SEVERITY).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Título" htmlFor="sim-ticket-title">
              <Input id="sim-ticket-title" name="title" required maxLength={200} defaultValue="El equipo dejó de reportar" />
            </Field>
            <Field label="Detalle (opcional)" htmlFor="sim-ticket-detail">
              <Textarea id="sim-ticket-detail" name="detail" maxLength={4000} className="min-h-16" />
            </Field>
          </ActionForm>
        </SimBlock>

        <SimBlock title="Resolver aviso" testId="sim-resolve">
          {openTickets.length > 0 ? (
            <ActionForm action={netopsSimAction} submitLabel="Resolver aviso" variant="secondary" className="mt-2 space-y-2">
              <input type="hidden" name="kind" value="resolve" />
              <Field label="Aviso abierto" htmlFor="sim-resolve-ticket">
                <Select id="sim-resolve-ticket" name="externalId" required>
                  {openTickets.map((t) => (
                    <option key={t.externalId} value={t.externalId}>{t.number} · {t.subject.slice(0, 60)}</option>
                  ))}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Minutos sin servicio" htmlFor="sim-resolve-minutes">
                  <Input id="sim-resolve-minutes" name="durationMin" inputMode="numeric" pattern="\d{1,6}" defaultValue="42" />
                </Field>
                <Field label="Causa (opcional)" htmlFor="sim-resolve-cause">
                  <Input id="sim-resolve-cause" name="cause" maxLength={2000} />
                </Field>
              </div>
            </ActionForm>
          ) : (
            <p className="mt-2 text-sm text-muted">No hay avisos de Vijor NetOps abiertos en la mesa de ayuda.</p>
          )}
        </SimBlock>

        <SimBlock title="Enviar uso mensual" testId="sim-usage">
          <ActionForm action={netopsSimAction} submitLabel="Enviar uso" variant="secondary" className="mt-2 space-y-2">
            <input type="hidden" name="kind" value="usage" />
            <AccountSelect id="sim-usage-account" accounts={accounts} />
            <Field label="Mes" htmlFor="sim-usage-period" hint={periodLabel(previousPeriod)}>
              <Input id="sim-usage-period" name="period" required pattern="\d{4}-\d{2}" defaultValue={previousPeriod} />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Equipos contados" htmlFor="sim-usage-devices" hint="Se facturan">
                <Input id="sim-usage-devices" name="devicesCounted" required inputMode="numeric" pattern="\d{1,6}" defaultValue="5" />
              </Field>
              <Field label="Usuarios" htmlFor="sim-usage-users" hint="Informativo">
                <Input id="sim-usage-users" name="usersCounted" inputMode="numeric" pattern="\d{1,6}" />
              </Field>
              <Field label="Servidores" htmlFor="sim-usage-servers" hint="Informativo">
                <Input id="sim-usage-servers" name="servers" inputMode="numeric" pattern="\d{1,6}" />
              </Field>
            </div>
          </ActionForm>
        </SimBlock>

        <SimBlock title="Registrar acceso remoto" testId="sim-access">
          <ActionForm action={netopsSimAction} submitLabel="Registrar acceso" variant="secondary" className="mt-2 space-y-2">
            <input type="hidden" name="kind" value="access" />
            <AccountSelect id="sim-access-account" accounts={accounts} />
            <div className="grid grid-cols-2 gap-2">
              <Field label="Técnico (usuario en NetOps)" htmlFor="sim-access-tech">
                <Input id="sim-access-tech" name="technician" required maxLength={120} defaultValue="tecnico.demo" />
              </Field>
              <Field label="Nombre del técnico" htmlFor="sim-access-name">
                <Input id="sim-access-name" name="technicianName" maxLength={120} defaultValue="Técnico de prueba" />
              </Field>
              <Field label="Equipo" htmlFor="sim-access-device">
                <Input id="sim-access-device" name="device" required maxLength={120} defaultValue="PC-RECEPCION" />
              </Field>
              <Field label="Acción" htmlFor="sim-access-action">
                <Select id="sim-access-action" name="action" defaultValue="remote_session">
                  <option value="remote_session">Sesión remota</option>
                  <option value="command">Comando</option>
                  <option value="script">Script</option>
                </Select>
              </Field>
            </div>
          </ActionForm>
        </SimBlock>

        <SimBlock title="Reportar controles" testId="sim-controls">
          <ActionForm action={netopsSimAction} submitLabel="Reportar controles" variant="secondary" className="mt-2 space-y-2" resetOnSuccess={false}>
            <input type="hidden" name="kind" value="controls" />
            <p className="text-xs text-muted">El simulador nunca reporta un control como real: fuera de desarrollo los candados siguen cerrados.</p>
            <div className="grid gap-1 sm:grid-cols-2">
              {Object.entries(NETOPS_CONTROL_LABEL).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name={`control:${key}`} defaultChecked={active.has(key)} />
                  {label}
                </label>
              ))}
            </div>
          </ActionForm>
        </SimBlock>

        <SimBlock title="Publicar informe técnico" testId="sim-report">
          <ActionForm action={netopsSimAction} submitLabel="Publicar informe" variant="secondary" className="mt-2 space-y-2">
            <input type="hidden" name="kind" value="report" />
            <AccountSelect id="sim-report-account" accounts={accounts} />
            <Field label="Mes" htmlFor="sim-report-period" hint={periodLabel(previousPeriod)}>
              <Input id="sim-report-period" name="period" required pattern="\d{4}-\d{2}" defaultValue={previousPeriod} />
            </Field>
            <Field label="Enlace (opcional)" htmlFor="sim-report-url" hint="Vacío: un enlace de prueba de NetOps.">
              <Input id="sim-report-url" name="url" type="url" maxLength={2000} />
            </Field>
          </ActionForm>
        </SimBlock>
      </div>
    </Panel>
  );
}
