import { Field, Input, Select, Textarea } from "@vijor/ui";
import type { ReactNode } from "react";

import { ActionForm } from "@/components/action-form";
import { Panel } from "@/components/ui";
import { createLinkMonitorAction, runJobAction, simulateAction } from "@/lib/actions";
import { ALERT_KIND, ALERT_SEVERITY, periodLabel } from "@/lib/format";
import type { AgentView, AlertView, LinkMonitorView, MonitoreoAccountView } from "@/lib/types";

/** "Nuevo monitor de enlace" (F11.1): the sites are the account's sites as monitoreo knows them (its read model). */
export function NewMonitorForm({ account }: { account: MonitoreoAccountView }) {
  if (account.sites.length === 0) return <p className="mt-2 text-sm text-muted">Monitoreo todavía no tiene sedes de esta cuenta.</p>;
  // preselect the first internet site that still has no monitor (N21)
  const firstSite = account.sites.find((s) => account.unmonitoredInternetSites.includes(s.name)) ?? account.sites[0];
  return (
    <ActionForm action={createLinkMonitorAction} submitLabel="Guardar monitor" className="mt-3 space-y-3">
      <input type="hidden" name="accountId" value={account.accountId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Sede" htmlFor="lm-site">
          <Select id="lm-site" name="siteId" required defaultValue={firstSite?.siteId ?? ""}>
            {account.sites.map((s) => (
              <option key={s.siteId} value={s.siteId}>{s.name} · {s.address}</option>
            ))}
          </Select>
        </Field>
        <Field label="Método" htmlFor="lm-method" hint="http: una dirección web; tcp: equipo y puerto.">
          <Select id="lm-method" name="method" defaultValue="http">
            <option value="http">http</option>
            <option value="tcp">tcp</option>
          </Select>
        </Field>
      </div>
      <Field label="Destino" htmlFor="lm-target" hint="Ej.: https://router.cliente.com.pa o 190.140.10.1:443 — algo que solo responde cuando el enlace del cliente está arriba.">
        <Input id="lm-target" name="target" required minLength={3} maxLength={500} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Operador" htmlFor="lm-carrier">
          <Input id="lm-carrier" name="carrierName" maxLength={120} />
        </Field>
        <Field label="Circuito" htmlFor="lm-circuit">
          <Input id="lm-circuit" name="circuitId" maxLength={80} />
        </Field>
        <Field label="Correo del operador" htmlFor="lm-carrier-email" hint="Recibe el reclamo cuando el enlace cae.">
          <Input id="lm-carrier-email" name="carrierEmail" type="email" maxLength={200} />
        </Field>
        <Field label="Teléfono del operador" htmlFor="lm-carrier-phone">
          <Input id="lm-carrier-phone" name="carrierPhone" type="tel" minLength={6} maxLength={30} />
        </Field>
      </div>
      <Field label="Cuenta o número de servicio del cliente con el operador" htmlFor="lm-carrier-account" hint="Va en el reclamo al operador.">
        <Input id="lm-carrier-account" name="carrierAccountRef" maxLength={120} />
      </Field>
    </ActionForm>
  );
}

const MANUAL_JOBS = [
  { job: "preventive-visits", label: "Agendar preventivas", hint: "Visitas preventivas del mes en curso (mesa de ayuda)." },
  { job: "sweep", label: "Revisar SLA", hint: "Escalamientos e incumplimientos de los tickets abiertos (mesa de ayuda)." },
] as const;

function JobForm({ job, label, hint }: { job: string; label: string; hint: string }) {
  return (
    <ActionForm action={runJobAction} submitLabel={label} variant="secondary" className="rounded-lg border border-line p-3">
      <input type="hidden" name="job" value={job} />
      <p className="text-sm text-muted">{hint}</p>
    </ActionForm>
  );
}

/**
 * Admin buttons: the scheduled jobs run on their own; these run them now. "Sondear enlaces" without a monitor probes
 * only the monitors whose interval elapsed (F11.2), which the automatic pass keeps current; a chosen monitor is
 * always probed (`monitorId`), with one control-target check like any pass.
 */
export function JobsPanel({ previousPeriod, currentPeriod, monitors }: { previousPeriod: string; currentPeriod: string; monitors: LinkMonitorView[] }) {
  const active = monitors.filter((m) => m.active);
  return (
    <Panel title="Procesos" testId="monitoreo-jobs">
      <p className="mt-1 text-xs text-muted">Corren solos según su horario; aquí se ejecutan a mano (solo administración).</p>
      <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <ActionForm action={runJobAction} submitLabel="Contar equipos" variant="secondary" className="rounded-lg border border-line p-3">
          <input type="hidden" name="job" value="device-count" />
          <Field label="Período" htmlFor="job-period" hint="Ajusta los usuarios facturados de cada contrato de soporte.">
            <Select id="job-period" name="period" defaultValue={previousPeriod}>
              <option value={previousPeriod}>{periodLabel(previousPeriod)} (mes anterior)</option>
              <option value={currentPeriod}>{periodLabel(currentPeriod)} (mes en curso)</option>
            </Select>
          </Field>
        </ActionForm>
        <JobForm job="backup-check" label="Revisar respaldos" hint="Abre o actualiza un ticket por cada respaldo fallido." />
        <ActionForm action={runJobAction} submitLabel="Sondear enlaces" variant="secondary" className="rounded-lg border border-line p-3">
          <input type="hidden" name="job" value="link-probe" />
          <Field
            label="Monitor"
            htmlFor="job-monitor"
            hint="Sin elegir, sondea solo los monitores cuyo intervalo ya venció: el sondeo automático ya los revisa solo. Elige uno para sondearlo ahora."
          >
            <Select id="job-monitor" name="monitorId" defaultValue="">
              <option value="">Los que ya toca sondear</option>
              {active.map((m) => (
                <option key={m.id} value={m.id}>{m.siteName} · {m.target}</option>
              ))}
            </Select>
          </Field>
        </ActionForm>
        {MANUAL_JOBS.map((j) => (
          <JobForm key={j.job} job={j.job} label={j.label} hint={j.hint} />
        ))}
      </div>
    </Panel>
  );
}

function agentLabel(a: AgentView): string {
  return `${a.hostname}${a.company ? ` · ${a.company}` : " · sin cliente"}`;
}

function SimBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line p-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const none = (text: string) => <p className="mt-2 text-sm text-muted">{text}</p>;

/** Dev panel (only when monitoreo `/status.devTools`): feeds monitoreo the way Tactical RMM and the probes would. */
export function DevPanel({ account, agents, openAlerts, monitors }: { account: MonitoreoAccountView | null; agents: AgentView[]; openAlerts: AlertView[]; monitors: LinkMonitorView[] }) {
  const live = agents.filter((a) => !a.retiredAt);
  const activeMonitors = monitors.filter((m) => m.active);
  return (
    <Panel title="Simulador (solo desarrollo)" testId="monitoreo-dev" className="border-dashed">
      <p className="mt-1 text-xs text-muted">Existe solo en desarrollo y pruebas. Todo lo que crea queda marcado como simulado.</p>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <SimBlock title="Simular equipos">
          {account ? (
            <ActionForm action={simulateAction} submitLabel="Simular equipos" variant="secondary" className="mt-2 space-y-2">
              <input type="hidden" name="kind" value="agents" />
              <input type="hidden" name="accountId" value={account.accountId} />
              <p className="text-xs text-muted">Para {account.company}. Repetir un nombre actualiza el mismo equipo.</p>
              <Field label="Nombres de equipo (uno por línea)" htmlFor="sim-hostnames">
                <Textarea id="sim-hostnames" name="hostnames" required className="min-h-20" defaultValue={"PC-RECEPCION\nPC-CONTABILIDAD"} />
              </Field>
              <Field label="Tipo" htmlFor="sim-type">
                <Select id="sim-type" name="monitoringType" defaultValue="workstation">
                  <option value="workstation">Estación de trabajo</option>
                  <option value="server">Servidor</option>
                </Select>
              </Field>
            </ActionForm>
          ) : (
            none("Elige un cliente arriba para simular sus equipos.")
          )}
        </SimBlock>

        <SimBlock title="Simular alerta crítica">
          {live.length > 0 ? (
            <ActionForm action={simulateAction} submitLabel="Simular alerta" variant="secondary" className="mt-2 space-y-2">
              <input type="hidden" name="kind" value="alert" />
              <Field label="Equipo" htmlFor="sim-alert-agent">
                <Select id="sim-alert-agent" name="agentId" required>
                  {live.map((a) => (
                    <option key={a.id} value={a.id}>{agentLabel(a)}</option>
                  ))}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Severidad" htmlFor="sim-alert-severity">
                  <Select id="sim-alert-severity" name="severity" defaultValue="critical">
                    {Object.entries(ALERT_SEVERITY).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Tipo de alerta" htmlFor="sim-alert-kind">
                  <Select id="sim-alert-kind" name="alertKind" defaultValue="availability">
                    {Object.entries(ALERT_KIND).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Mensaje" htmlFor="sim-alert-message">
                <Input id="sim-alert-message" name="message" required minLength={3} maxLength={2000} defaultValue="El equipo dejó de reportar" />
              </Field>
            </ActionForm>
          ) : (
            none("Primero simula equipos.")
          )}
        </SimBlock>

        <SimBlock title="Resolver alerta">
          {openAlerts.length > 0 ? (
            <ActionForm action={simulateAction} submitLabel="Resolver alerta" variant="secondary" className="mt-2 space-y-2">
              <input type="hidden" name="kind" value="resolve" />
              <Field label="Alerta abierta" htmlFor="sim-resolve-alert">
                <Select id="sim-resolve-alert" name="alertId" required>
                  {openAlerts.map((a) => (
                    <option key={a.id} value={a.rmmAlertId}>{a.hostname ?? "Equipo"} · {a.message.slice(0, 60)}</option>
                  ))}
                </Select>
              </Field>
            </ActionForm>
          ) : (
            none("No hay alertas abiertas.")
          )}
        </SimBlock>

        <SimBlock title="Simular respaldo fallido">
          {live.length > 0 ? (
            <ActionForm action={simulateAction} submitLabel="Simular respaldo" variant="secondary" className="mt-2 space-y-2">
              <input type="hidden" name="kind" value="backup" />
              <Field label="Equipo" htmlFor="sim-backup-agent">
                <Select id="sim-backup-agent" name="agentId" required>
                  {live.map((a) => (
                    <option key={a.id} value={a.id}>{agentLabel(a)}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Resultado" htmlFor="sim-backup-ok">
                <Select id="sim-backup-ok" name="ok" defaultValue="false">
                  <option value="false">Falló (último correcto hace 3 días)</option>
                  <option value="true">Correcto</option>
                </Select>
              </Field>
              <Field label="Detalle" htmlFor="sim-backup-detail">
                <Input id="sim-backup-detail" name="detail" maxLength={2000} defaultValue="La tarea de respaldo nocturno falló" />
              </Field>
            </ActionForm>
          ) : (
            none("Primero simula equipos.")
          )}
        </SimBlock>

        <SimBlock title="Forzar enlace caído/arriba">
          {activeMonitors.length > 0 ? (
            <ActionForm action={simulateAction} submitLabel="Forzar enlace" variant="secondary" className="mt-2 space-y-2">
              <input type="hidden" name="kind" value="link" />
              <Field label="Monitor" htmlFor="sim-link-monitor">
                <Select id="sim-link-monitor" name="monitorId" required>
                  {activeMonitors.map((m) => (
                    <option key={m.id} value={m.id}>{m.siteName} · {m.target}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Estado" htmlFor="sim-link-status">
                <Select id="sim-link-status" name="status" defaultValue="down">
                  <option value="down">Caído</option>
                  <option value="up">Arriba</option>
                </Select>
              </Field>
            </ActionForm>
          ) : (
            none("No hay monitores de enlace activos.")
          )}
        </SimBlock>
      </div>
    </Panel>
  );
}
