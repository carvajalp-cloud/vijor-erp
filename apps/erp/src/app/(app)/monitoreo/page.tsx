import { Field, Select, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { auth } from "@/auth";
import { DevPanel, JobsPanel, NewMonitorForm } from "@/components/monitoreo-forms";
import {
  AccountsOverview,
  AgentsTable,
  AlertsTable,
  BackupsTable,
  CountsTable,
  IncidentsTable,
  MonitorsTable,
  type TicketRefs,
} from "@/components/monitoreo-tables";
import { Banner, PageHeader, Panel, ResultRows, ServiceProblem } from "@/components/ui";
import { type ApiResult, apiResult, tryApi } from "@/lib/api";
import { panamaPeriod, shortTime } from "@/lib/format";
import { type SearchParams, isUuid, one, qs } from "@/lib/params";
import { ADMIN, R2, hasRole } from "@/lib/roles";
import type {
  AgentView,
  AlertView,
  BackupView,
  DeviceCountView,
  LinkIncidentView,
  LinkMonitorView,
  MonitoreoAccountView,
  MonitoreoStatus,
  TicketListItem,
} from "@/lib/types";

const TITLE = "Monitoreo";
const SUBTITLE = "Equipos con agente, alertas, respaldos y enlaces de internet de los clientes";
const NOT_FETCHED: ApiResult<AlertView[]> = { ok: true, data: [] };
/** monitoreo's `listQuery` maximum: the current-state lists ask for it, and a full page says so (never a silent cut). */
const LIMIT = 500;
/** History-like lists (incidents, monthly counts, alerts without a customer): the most recent ones. */
const RECENT = 50;
/** mesa's `ticketListQuery` maximum. */
const MESA_LIMIT = 200;

/**
 * mesa's open link and backup tickets by external ref. A tryApi fallback is enough here: without it "Ver ticket"
 * keeps monitoreo's stored id, which still opens a real (maybe already closed) ticket.
 */
async function openTicketRefs(): Promise<TicketRefs> {
  const [links, rmm] = await Promise.all([
    tryApi<TicketListItem[]>("mesa", `/tickets${qs({ channel: "monitor", open: "true", limit: MESA_LIMIT })}`, []),
    tryApi<TicketListItem[]>("mesa", `/tickets${qs({ channel: "rmm", open: "true", limit: MESA_LIMIT })}`, []),
  ]);
  const refs = new Map<string, string>();
  for (const t of [...links, ...rmm]) {
    if (t.externalRef && (t.externalRef.startsWith("link:") || t.externalRef.startsWith("backup:")) && !refs.has(t.externalRef)) refs.set(t.externalRef, t.id);
  }
  return refs;
}

/** /monitoreo (CONTRACT §9.3): every panel comes from monitoreo through apiResult, so an outage is said, never hidden. */
export default async function MonitoreoPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const raw = one((await searchParams)["accountId"]);
  const accountId = isUuid(raw) ? raw : "";
  const [session, status, accountsResult] = await Promise.all([
    auth(),
    apiResult<MonitoreoStatus>("monitoreo", "/status"),
    apiResult<MonitoreoAccountView[]>("monitoreo", "/accounts"),
  ]);

  if (!status.ok) {
    // service down (or no access): one explicit notice instead of a page of empty tables (trap #54, REQ-17)
    return (
      <div className="space-y-6">
        <PageHeader title={TITLE} subtitle={SUBTITLE} />
        <ServiceProblem what="Monitoreo" status={status.status} />
      </div>
    );
  }

  const s = status.data;
  const roles = session?.roles ?? [];
  const canCoordinate = hasRole(roles, R2);
  const isAdmin = hasRole(roles, ADMIN);
  const showCustomer = accountId === "";
  const scope = { accountId: accountId || undefined };
  const [agents, alerts, unmapped, backups, monitors, incidents, counts, refs] = await Promise.all([
    apiResult<AgentView[]>("monitoreo", `/agents${qs({ ...scope, limit: LIMIT })}`),
    // with "Todos los clientes" the alerts without a customer are listed apart ("Alertas sin cliente", N14): filtered by
    // monitoreo, so they never push mapped alerts (the ones that open tickets) out of the page
    apiResult<AlertView[]>("monitoreo", `/alerts${qs({ ...scope, open: "true", ...(showCustomer ? { unmapped: "false" } : {}), limit: LIMIT })}`),
    showCustomer ? apiResult<AlertView[]>("monitoreo", `/alerts${qs({ unmapped: "true", open: "true", limit: RECENT })}`) : Promise.resolve(NOT_FETCHED),
    apiResult<BackupView[]>("monitoreo", `/backups${qs({ ...scope, limit: LIMIT })}`),
    apiResult<LinkMonitorView[]>("monitoreo", `/link-monitors${qs({ ...scope, limit: LIMIT })}`),
    apiResult<LinkIncidentView[]>("monitoreo", `/link-incidents${qs({ ...scope, limit: RECENT })}`),
    apiResult<DeviceCountView[]>("monitoreo", `/device-counts${qs({ ...scope, limit: RECENT })}`),
    openTicketRefs(),
  ]);

  const accounts = accountsResult.ok ? [...accountsResult.data].sort((a, b) => a.company.localeCompare(b.company, "es")) : [];
  const companies = new Map(accounts.map((a) => [a.accountId, a.company]));
  const account = accounts.find((a) => a.accountId === accountId) ?? null;
  const siteNames = new Map((monitors.ok ? monitors.data : []).map((m) => [m.id, m.siteName]));
  const unmonitored = s.unmonitoredInternetSites ?? [];
  const firstPage = showCustomer ? `Se muestran los primeros ${LIMIT}: elige un cliente arriba para acotar.` : `Se muestran los primeros ${LIMIT}.`;

  return (
    <div className="space-y-6">
      <PageHeader title={TITLE} subtitle={SUBTITLE} />

      {s.mode === "simulated" ? (
        <Banner tone="info" testId="banner-simulated">
          Modo simulado: equipos, alertas y respaldos vienen del simulador hasta conectar Tactical RMM.
        </Banner>
      ) : null}
      {s.controlBlindSince ? (
        <Banner tone="danger" testId="banner-control">
          El monitoreo de enlaces está sin control desde {shortTime(s.controlBlindSince)}: el destino de control ({s.controlTarget}) no responde, así que
          ningún enlace se marca como caído hasta que vuelva.
        </Banner>
      ) : null}
      {unmonitored.length > 0 ? (
        <Banner tone="warning" testId="banner-unmonitored">
          Sedes con internet sin monitor:{" "}
          {unmonitored.map((u, i) => (
            <span key={`${u.accountId}-${u.site}`}>
              {i > 0 ? ", " : ""}
              <Link href={`/monitoreo?accountId=${u.accountId}`} className="font-medium underline">
                {u.company} · {u.site}
              </Link>
            </span>
          ))}
          .
        </Banner>
      ) : null}
      {s.rmmSyncError ? (
        // monitoreo's message is a full Spanish sentence that names Tactical RMM itself ("Tactical RMM rechazó la clave…")
        <Banner tone="danger" testId="banner-rmm-sync">
          Falló la última sincronización de equipos y alertas: {s.rmmSyncError}
        </Banner>
      ) : null}

      <p className="text-sm text-muted" data-testid="monitoreo-summary">
        {s.activeMonitors} monitor(es) de enlace activo(s) · último sondeo {shortTime(s.lastProbeRunAt)}
        {s.lastProbeControlOk === false ? " (el destino de control no respondió)" : ""} · procesos programados{" "}
        {s.jobsEnabled ? "activos" : "sin Redis: corren solo los ciclos internos"}
      </p>

      <form method="get" action="/monitoreo" className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4" data-testid="monitoreo-account">
        <div className="min-w-64 flex-1">
          <Field label="Cliente" htmlFor="m-account">
            <Select id="m-account" name="accountId" defaultValue={accountId}>
              <option value="">Todos los clientes</option>
              {accounts.map((a) => (
                <option key={a.accountId} value={a.accountId}>{a.company}</option>
              ))}
            </Select>
          </Field>
        </div>
        <button type="submit" className={buttonClasses("secondary", "sm", "mb-1")}>Ver</button>
        {accountId ? <Link href="/monitoreo" className={buttonClasses("ghost", "sm", "mb-1")}>Todos los clientes</Link> : null}
        {accountId ? <Link href={`/clientes/${accountId}`} className={buttonClasses("ghost", "sm", "mb-1")}>Ficha del cliente</Link> : null}
      </form>
      {!accountsResult.ok ? <ServiceProblem what="Monitoreo (clientes)" status={accountsResult.status} /> : null}
      {accountId && accountsResult.ok && !account ? (
        <Banner tone="warning">Esta cuenta todavía no está en monitoreo (llega con el evento de la cuenta o con una republicación desde clientes).</Banner>
      ) : null}

      {isAdmin ? <JobsPanel previousPeriod={panamaPeriod(new Date(), -1)} currentPeriod={panamaPeriod()} monitors={monitors.ok ? monitors.data : []} /> : null}

      {showCustomer && accounts.length > 0 ? (
        <Panel title="Clientes en monitoreo">
          <AccountsOverview rows={accounts} />
        </Panel>
      ) : null}

      <Panel title="Equipos con agente" testId="panel-agents">
        <ResultRows result={agents} what="Monitoreo" empty="Sin equipos con agente todavía." limit={LIMIT} more={firstPage}>
          {(rows) => <AgentsTable rows={rows} companies={companies} showCustomer={showCustomer} canEdit={canCoordinate} />}
        </ResultRows>
      </Panel>

      <Panel title="Alertas abiertas" testId="panel-alerts">
        <ResultRows result={alerts} what="Monitoreo" empty="Sin alertas abiertas." limit={LIMIT} more={firstPage}>
          {(rows) => <AlertsTable rows={rows} companies={companies} showCustomer={showCustomer} testId="monitoreo-alerts" />}
        </ResultRows>
      </Panel>

      {showCustomer ? (
        <Panel title="Alertas sin cliente" testId="panel-unmapped">
          <p className="mt-1 text-xs text-muted">Equipos que el RMM reporta pero que no están ligados a ninguna cuenta: no abren tickets.</p>
          <ResultRows result={unmapped} what="Monitoreo" empty="Ninguna." limit={RECENT} more={`Se muestran las ${RECENT} más recientes.`}>
            {(rows) => <AlertsTable rows={rows} companies={companies} showCustomer={false} testId="monitoreo-unmapped" />}
          </ResultRows>
        </Panel>
      ) : null}

      <Panel title="Respaldos" testId="panel-backups">
        <ResultRows result={backups} what="Monitoreo" empty="Sin datos de respaldo todavía." limit={LIMIT} more={firstPage}>
          {(rows) => <BackupsTable rows={rows} companies={companies} showCustomer={showCustomer} refs={refs} />}
        </ResultRows>
      </Panel>

      <Panel title="Monitores de enlace" testId="panel-links">
        <ResultRows result={monitors} what="Monitoreo" empty="Sin monitores de enlace." limit={LIMIT} more={firstPage}>
          {(rows) => <MonitorsTable rows={rows} companies={companies} showCustomer={showCustomer} canEdit={canCoordinate} refs={refs} />}
        </ResultRows>
      </Panel>

      {canCoordinate ? (
        <Panel title="Nuevo monitor de enlace" testId="panel-new-link">
          {account ? (
            <>
              {account.internetSites.length > 0 ? (
                <p className="mt-1 text-xs text-muted">
                  Internet contratado en: {account.internetSites.join(", ")}
                  {account.unmonitoredInternetSites.length > 0 ? ` · sin monitor: ${account.unmonitoredInternetSites.join(", ")}` : " · todas con monitor"}
                </p>
              ) : null}
              <NewMonitorForm account={account} />
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">Elige un cliente arriba para agregar un monitor en una de sus sedes.</p>
          )}
        </Panel>
      ) : null}

      <Panel title="Incidentes de enlace" testId="panel-incidents">
        <ResultRows result={incidents} what="Monitoreo" empty="Sin incidentes de enlace." limit={RECENT} more={`Se muestran los ${RECENT} más recientes.`}>
          {(rows) => (
            <IncidentsTable rows={rows} siteNames={siteNames} companies={companies} showCustomer={showCustomer} refs={refs} canEdit={canCoordinate} thresholdMin={s.creditClaimThresholdMin ?? null} />
          )}
        </ResultRows>
      </Panel>

      <Panel title="Conteo mensual de equipos" testId="panel-counts">
        <ResultRows result={counts} what="Monitoreo" empty="Sin conteos todavía." limit={RECENT} more={`Se muestran los ${RECENT} más recientes.`}>
          {(rows) => <CountsTable rows={rows} companies={companies} />}
        </ResultRows>
      </Panel>

      {s.devTools ? (
        <DevPanel
          account={account}
          agents={agents.ok ? agents.data : []}
          openAlerts={[...(alerts.ok ? alerts.data : []), ...(unmapped.ok ? unmapped.data : [])]}
          monitors={monitors.ok ? monitors.data : []}
        />
      ) : null}
    </div>
  );
}
