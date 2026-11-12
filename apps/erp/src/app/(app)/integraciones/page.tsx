import { auth } from "@/auth";
import { ControlsTable, CustomersTable, DeliveriesTable, NetopsDevPanel, type OpenNetopsTicket } from "@/components/integraciones";
import { Banner, PageHeader, Panel, ResultRows, ServiceProblem, Stat } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import type { ControlsView } from "@/lib/flags";
import { NETOPS_MODE, dateTime, panamaPeriod } from "@/lib/format";
import { qs } from "@/lib/params";
import { ADMIN, R2, hasRole } from "@/lib/roles";
import type { CustomerSyncView, DeliveryView, IntegracionesStatus, TicketListItem } from "@/lib/types";

const TITLE = "Integraciones";
const SUBTITLE = "Conexión con Vijor NetOps: avisos técnicos, uso mensual y controles de las promesas.";
/** integraciones' list maximums (CONTRACT §4.1). */
const CUSTOMERS_LIMIT = 500;
const DELIVERIES_LIMIT = 50;
const MESA_LIMIT = 200;
const NETOPS_REF = "netops:";

/**
 * /integraciones (Phase 8, CONTRACT §9.1): the ERP side of Vijor NetOps. Technical monitoring (equipment, alerts,
 * backups, links) lives in NetOps; here the coordinator sees what NetOps sends and receives, and the controls the
 * promise locks read. Every panel comes from integraciones through apiResult, so an outage is said, never hidden.
 */
export default async function IntegracionesPage() {
  const session = await auth();
  const roles = session?.roles ?? [];
  if (!hasRole(roles, R2)) {
    return (
      <div className="space-y-6">
        <PageHeader title={TITLE} />
        <ServiceProblem what={TITLE} status={403} />
      </div>
    );
  }
  const status = await apiResult<IntegracionesStatus>("integraciones", "/status");
  if (!status.ok) {
    // service down (or no access): one explicit notice instead of a page of empty tables (trap #54, REQ-17)
    return (
      <div className="space-y-6">
        <PageHeader title={TITLE} subtitle={SUBTITLE} />
        <ServiceProblem what={TITLE} status={status.status} />
      </div>
    );
  }
  const s = status.data;
  const isAdmin = hasRole(roles, ADMIN);
  const [controls, customers, deliveries, accounts, netopsTickets] = await Promise.all([
    apiResult<ControlsView>("integraciones", "/controls"),
    apiResult<CustomerSyncView[]>("integraciones", `/customers${qs({ limit: CUSTOMERS_LIMIT })}`),
    apiResult<DeliveryView[]>("integraciones", `/deliveries${qs({ limit: DELIVERIES_LIMIT })}`),
    s.devTools ? tryApi<{ id: string; company: string }[]>("clientes", "/accounts?status=activo", []) : Promise.resolve([]),
    s.devTools ? tryApi<TicketListItem[]>("mesa", `/tickets${qs({ channel: "monitor", open: "true", limit: MESA_LIMIT })}`, []) : Promise.resolve([]),
  ]);
  const unsynced = s.customers.pendiente + s.customers.error;
  const openTickets: OpenNetopsTicket[] = netopsTickets
    .filter((t) => t.externalRef?.startsWith(NETOPS_REF))
    .map((t) => ({ externalId: (t.externalRef ?? "").slice(NETOPS_REF.length), number: t.number, subject: t.subject }));

  return (
    <div className="space-y-6">
      <PageHeader title={TITLE} subtitle={SUBTITLE} />

      {s.mode === "simulated" ? (
        <Banner tone="info" testId="banner-simulated">
          Modo simulado: nada sale hacia Vijor NetOps.
        </Banner>
      ) : null}
      {s.mode === "real" && !s.webhookSecretStrong ? (
        <Banner tone="danger" testId="banner-secret">
          La clave de los avisos de Vijor NetOps es débil o de desarrollo: cámbiala antes de recibir avisos reales.
        </Banner>
      ) : null}

      <Panel title="Estado" testId="integraciones-status">
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Modo" value={NETOPS_MODE[s.mode] ?? s.mode} hint={s.mode === "real" ? (s.apiConfigured ? "Vijor NetOps conectado" : "falta la dirección o la clave de NetOps") : "sin Vijor NetOps real"} />
          <Stat label="Último aviso recibido" value={s.lastWebhookAt ? dateTime(s.lastWebhookAt) : "—"} hint={`${s.deliveries.procesado24h} procesado(s) en 24 h`} />
          <Stat label="Entregas pendientes" value={s.deliveries.pendiente} hint={`${s.deliveries.rechazado24h} rechazada(s) en 24 h`} />
          <Stat label="Clientes sin sincronizar" value={unsynced} hint={`${s.customers.total} cliente(s) · ${s.customers.error} con error`} />
        </div>
      </Panel>

      <Panel title="Controles que reporta NetOps" testId="panel-controls">
        <p className="mt-1 text-xs text-muted">Las promesas del sitio que dependen de Vijor NetOps se encienden en el Catálogo solo cuando NetOps reporta su control activo y real.</p>
        {controls.ok ? (
          <ControlsTable view={controls.data} />
        ) : (
          <div className="mt-3">
            <ServiceProblem what="Integraciones (controles)" status={controls.status} />
          </div>
        )}
      </Panel>

      <Panel title="Clientes enviados" testId="panel-customers">
        <p className="mt-1 text-xs text-muted">Los datos de cada cliente que Vijor NetOps necesita (estado, servicios, sedes y contactos para avisos). Se envían solos cuando cambian.</p>
        <ResultRows result={customers} what={TITLE} empty="Todavía no hay clientes enviados." limit={CUSTOMERS_LIMIT}>
          {(rows) => <CustomersTable rows={rows} isAdmin={isAdmin} />}
        </ResultRows>
      </Panel>

      <Panel title="Entregas recientes" testId="panel-deliveries">
        <p className="mt-1 text-xs text-muted">Los avisos que Vijor NetOps envió al ERP (tickets, uso mensual, accesos, controles, informes).</p>
        <ResultRows result={deliveries} what={TITLE} empty="Todavía no llegan avisos de Vijor NetOps." limit={DELIVERIES_LIMIT} more={`Se muestran las ${DELIVERIES_LIMIT} más recientes.`}>
          {(rows) => <DeliveriesTable rows={rows} isAdmin={isAdmin} />}
        </ResultRows>
      </Panel>

      {s.devTools ? (
        <NetopsDevPanel
          accounts={[...accounts].sort((a, b) => a.company.localeCompare(b.company, "es"))}
          openTickets={openTickets}
          previousPeriod={panamaPeriod(new Date(), -1)}
          controls={controls.ok ? controls.data : null}
        />
      ) : null}
    </div>
  );
}
