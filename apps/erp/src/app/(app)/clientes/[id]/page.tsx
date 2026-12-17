import { Field, Input } from "@vijor/ui";
import { buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { AccountAccessLogTab } from "@/components/account-access-log";
import { EquipmentTable, NewEquipmentForm } from "@/components/account-equipment";
import { AccountM365Tab } from "@/components/account-m365";
import { AccountReportsTab } from "@/components/account-reports";
import { type AccountTab, AccountTabs, AccountTicketsTable, AccountVisitsTable, QuotaSummary, accountTab } from "@/components/account-tabs";
import { AccountBillingTab } from "@/components/billing-account";
import { ContractCancelForm } from "@/components/contract-cancel-form";
import { PageHeader, Panel, Pill, ServiceProblem } from "@/components/ui";
import { agentPermissionAction, updateFiscalAction } from "@/lib/actions";
import { quoteForAccountAction } from "@/lib/actions";
import { ApiError, type ApiResult, api, apiResult, isNextControlFlow } from "@/lib/api";
import { PENDING_EMAIL, PENDING_WHATSAPP, fiscalPending } from "@/lib/format";
import { BREACH_KIND, CONTRACT_STATUS, contractKindLabel, dateTime, money, panamaPeriod, panamaPeriodStart, periodLabel } from "@/lib/format";
import { type SearchParams, isUuid, one, qs } from "@/lib/params";
import { R1, hasRole } from "@/lib/roles";
import type { EquipmentView, QuotaView, SlaBreachView, TicketListItem, UserCountView, VisitView } from "@/lib/types";

interface Account {
  id: string; company: string; ruc: string; dv: string; legalRepresentative: string | null; status: string; billingEmail: string; whatsapp: string; keycloakUserIds: string[]; createdAt: string;
  contacts: { id: string; name: string; role: string | null; phone: string | null; email: string | null; portalAccess: boolean; keycloakUserId: string | null }[];
  sites: { id: string; name: string; address: string; onsiteCoverage: boolean }[];
  contracts: { id: string; number: string; kind: string; planName: string; users: number; visitsIncluded: number; monthlyTotal: string; status: string; startAt: string; endAt: string; autoRenew: boolean; withinGuarantee: boolean | null; cancelledAt: string | null; sites: string[] }[];
}

const DAY_MS = 86_400_000;

/** A mesa panel without data for this account (not in mesa's read model: 404/409) or mesa failing. */
function MesaProblem({ status }: { status: number | null }) {
  if (status === 404 || status === 409) return <p className="mt-2 text-sm text-muted">Sin datos de la mesa de ayuda para esta cuenta.</p>;
  return (
    <div className="mt-3">
      <ServiceProblem what="Mesa de ayuda" status={status} />
    </div>
  );
}

/**
 * "Usuarios contados (NetOps): N en <periodo> · se facturan M" for a soporte contract (F12.4; Phase 8: the monthly
 * device count comes from Vijor NetOps through integraciones and clientes).
 */
function UserCount({ counts, contractId }: { counts: ApiResult<UserCountView[]> | null; contractId: string }) {
  if (!counts || (!counts.ok && (counts.status === 403 || counts.status === 401))) return null;
  const last = counts.ok ? counts.data.find((r) => r.contractId === contractId) : undefined;
  return (
    <div className="sm:col-span-2" data-testid="user-count">
      <dt className="text-muted">Usuarios contados (NetOps)</dt>
      <dd>{!counts.ok ? "no disponible en este momento" : last ? `${last.counted} en ${periodLabel(last.period)} · se facturan ${last.billed}` : "sin conteo todavía"}</dd>
    </div>
  );
}

/** Plan C: one line and one button; the AI never answers a failure (that is always a ticket). */
async function AgentToggle({ accountId }: { accountId: string }) {
  const r = await apiResult<{ allowed: boolean; agentOn: boolean }>("notificaciones", `/agente/permisos/${accountId}`);
  if (!r.ok) return null;
  const { allowed, agentOn } = r.data;
  return (
    <form action={agentPermissionAction} className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-line p-3" data-testid="agent-toggle">
      <input type="hidden" name="id" value={accountId} />
      <input type="hidden" name="allowed" value={allowed ? "false" : "true"} />
      <span>
        IA contesta sus consultas por WhatsApp: <b>{allowed ? "sí" : "no"}</b>
        {agentOn ? null : <span className="block text-xs text-muted">La IA está apagada para todos.</span>}
      </span>
      <button type="submit" className={buttonClasses(allowed ? "ghost" : "secondary", "sm")}>
        {allowed ? "Quitar" : "Permitir"}
      </button>
    </form>
  );
}

function Summary({ a, isAdmin, counts }: { a: Account; isAdmin: boolean; counts: ApiResult<UserCountView[]> | null }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="rounded-xl border border-line bg-white p-5 text-sm">
        <h2 className="font-bold">Contactos</h2>
        <ul className="mt-2 space-y-1">{a.contacts.map((c) => (<li key={c.id}>{c.name}{c.role ? ` · ${c.role}` : ""}{c.phone ? ` · ${c.phone}` : ""}{c.email ? ` · ${c.email}` : ""}{c.portalAccess ? <span className="ml-2 pill bg-brand-soft text-brand-dark">portal</span> : null}</li>))}</ul>
        <h2 className="mt-4 font-bold">Sedes</h2>
        <ul className="mt-2 space-y-1">{a.sites.map((s) => (<li key={s.id}>{s.name}: {s.address}{s.onsiteCoverage ? "" : " (sin cobertura en sitio)"}</li>))}</ul>
        <p className="mt-4 text-muted">Facturación: {a.billingEmail} · WhatsApp {a.whatsapp} · cliente desde {dateTime(a.createdAt)}</p>
        {isAdmin ? <AgentToggle accountId={a.id} /> : null}
      </div>
      <div className="space-y-4">
        {a.contracts.map((c) => (
          <div key={c.id} className="rounded-xl border border-line bg-white p-5 text-sm">
            <div className="flex items-center justify-between"><h2 className="font-bold">{c.kind === "internet" ? "Internet" : contractKindLabel(c.kind)} · {c.planName}</h2><Pill value={c.status} label={CONTRACT_STATUS[c.status]} /></div>
            <dl className="mt-2 grid gap-1 sm:grid-cols-2">
              <div><dt className="text-muted">Contrato</dt><dd>{c.number}</dd></div>
              {c.users ? <div><dt className="text-muted">Usuarios</dt><dd>{c.users} · {c.visitsIncluded} visita(s)/mes</dd></div> : null}
              {c.sites.length ? <div><dt className="text-muted">Sedes</dt><dd>{c.sites.join(", ")}</dd></div> : null}
              <div><dt className="text-muted">Mensualidad</dt><dd>{money(c.monthlyTotal)}</dd></div>
              <div><dt className="text-muted">Vigencia</dt><dd>{dateTime(c.startAt)} → {dateTime(c.endAt)}{c.autoRenew ? " (renueva solo)" : ""}</dd></div>
              {c.kind === "soporte" ? <UserCount counts={counts} contractId={c.id} /> : null}
              {c.cancelledAt ? <div className="sm:col-span-2"><dt className="text-muted">Cancelado</dt><dd>{dateTime(c.cancelledAt)}{c.withinGuarantee ? " · dentro de la garantía del primer mes" : ""}</dd></div> : null}
            </dl>
            {isAdmin && c.status !== "cancelado" ? (
              <details className="mt-3">
                <summary className="flex min-h-12 cursor-pointer items-center font-medium text-brand">Calcular terminación anticipada</summary>
                <ContractCancelForm contractId={c.id} accountId={a.id} isAdmin={isAdmin} />
              </details>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A1 (§5.5, §5.8): the account's SLA breaches of the last 90 days as mesa records them (simulated ones excluded). */
function Breaches({ result }: { result: ApiResult<SlaBreachView[]> }) {
  return (
    <Panel title="Incumplimientos de tiempos (últimos 90 días)" testId="account-breaches">
      {!result.ok ? (
        <MesaProblem status={result.status} />
      ) : result.data.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Sin incumplimientos registrados.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="data" data-testid="account-breaches-table">
            <thead>
              <tr><th>Ticket</th><th>Tipo</th><th>Vencía</th><th>Registrado</th></tr>
            </thead>
            <tbody>
              {result.data.map((b) => (
                <tr key={`${b.ticketId}-${b.kind}`}>
                  <td><Link href={`/tickets/${b.ticketId}`} className="font-medium text-brand hover:underline">{b.number}</Link></td>
                  <td>{BREACH_KIND[b.kind] ?? b.kind}</td>
                  <td>{dateTime(b.dueAt)}</td>
                  <td>{dateTime(b.breachedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

async function TicketsTab({ a }: { a: Account }) {
  const [result, breaches] = await Promise.all([
    apiResult<TicketListItem[]>("mesa", `/tickets${qs({ accountId: a.id, limit: 50 })}`),
    apiResult<SlaBreachView[]>("mesa", `/sla-breaches${qs({ accountId: a.id })}`),
  ]);
  return (
    <div className="space-y-6">
      <Panel title="Tickets de la cuenta" testId="tab-tickets">
        <div className="mt-2">
          <Link href={`/tickets/new?accountId=${a.id}`} className={buttonClasses("primary", "sm")}>Nuevo ticket</Link>
        </div>
        {!result.ok ? (
          <MesaProblem status={result.status} />
        ) : result.data.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Esta cuenta no tiene tickets todavía.</p>
        ) : (
          <>
            <AccountTicketsTable rows={result.data} />
            {result.data.length === 50 ? <p className="mt-2 text-xs text-muted">Se muestran los 50 más relevantes: la cola completa está en Mesa de ayuda.</p> : null}
          </>
        )}
      </Panel>
      <Breaches result={breaches} />
    </div>
  );
}

async function EquipmentTab({ a, canEdit }: { a: Account; canEdit: boolean }) {
  const result = await apiResult<EquipmentView[]>("mesa", `/accounts/${a.id}/equipment`);
  const sites = a.sites.map((s) => ({ id: s.id, name: s.name, address: s.address }));
  return (
    <div className="space-y-6">
      {canEdit ? (
        <Panel title="Agregar equipo" testId="equipment-form">
          <NewEquipmentForm accountId={a.id} sites={sites} />
        </Panel>
      ) : null}
      <Panel title="Equipos" testId="tab-equipos">
        {!result.ok ? (
          <MesaProblem status={result.status} />
        ) : result.data.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Sin equipos registrados.</p>
        ) : (
          <EquipmentTable accountId={a.id} items={result.data} sites={sites} canEdit={canEdit} />
        )}
      </Panel>
    </div>
  );
}

async function VisitsTab({ a }: { a: Account }) {
  const from = panamaPeriodStart(panamaPeriod()).toISOString();
  const to = new Date(Date.now() + 60 * DAY_MS).toISOString();
  const [quota, visits] = await Promise.all([
    apiResult<QuotaView>("mesa", `/accounts/${a.id}/visit-quota`),
    apiResult<VisitView[]>("mesa", `/visits${qs({ accountId: a.id, from, to })}`),
  ]);
  return (
    <div className="space-y-6">
      <Panel title="Visitas incluidas" testId="tab-visitas-quota">
        {quota.ok ? <QuotaSummary q={quota.data} /> : <MesaProblem status={quota.status} />}
      </Panel>
      <Panel title="Visitas del mes y próximas" testId="tab-visitas">
        {!visits.ok ? (
          <MesaProblem status={visits.status} />
        ) : visits.data.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Sin visitas este mes ni agendadas.</p>
        ) : (
          <AccountVisitsTable visits={visits.data} />
        )}
      </Panel>
    </div>
  );
}

function TabContent({ tab, a, roles, counts, sp }: { tab: AccountTab; a: Account; roles: string[]; counts: ApiResult<UserCountView[]> | null; sp: SearchParams }) {
  switch (tab) {
    // Phase 5 (§12.2)
    case "m365":
      return <AccountM365Tab accountId={a.id} roles={roles} msTenantId={one(sp["msTenantId"])} />;
    case "reportes":
      return <AccountReportsTab accountId={a.id} />;
    case "bitacora":
      return <AccountAccessLogTab accountId={a.id} quien={one(sp["quien"])} desde={one(sp["desde"])} hasta={one(sp["hasta"])} cursor={one(sp["cursor"])} />;
    case "tickets":
      return <TicketsTab a={a} />;
    case "equipos":
      return <EquipmentTab a={a} canEdit={hasRole(roles, R1)} />;
    case "facturacion":
      return <AccountBillingTab accountId={a.id} roles={roles} />;
    case "visitas":
      return <VisitsTab a={a} />;
    default:
      return <Summary a={a} isAdmin={roles.includes("admin")} counts={counts} />;
  }
}

/** Company and fiscal data: open and highlighted while a «Nuevo lead» customer still has none. */
function FiscalPanel({ a, msg }: { a: Account; msg: string | undefined }) {
  const pending = fiscalPending(a.ruc);
  return (
    <details open={pending || Boolean(msg)} className={`rounded-xl border p-4 ${pending ? "border-amber-200 bg-amber-50" : "border-line bg-white"}`} data-testid="fiscal-panel">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink">{pending ? "Faltan los datos fiscales: complétalos para poder facturar" : "Editar datos de la empresa"}</summary>
      {msg ? <p className={`mt-2 text-sm ${msg === "ok" ? "text-green-700" : "text-red-600"}`} role="status">{msg === "ok" ? "Datos guardados." : msg}</p> : null}
      <form action={updateFiscalAction} className="mt-3 grid gap-4 sm:grid-cols-2">
        <input type="hidden" name="id" value={a.id} />
        <Field label="Empresa" htmlFor="f-company" required><Input id="f-company" name="company" defaultValue={a.company} required /></Field>
        <Field label="RUC o cédula" htmlFor="f-ruc" required><Input id="f-ruc" name="ruc" defaultValue={pending ? "" : a.ruc} required /></Field>
        <Field label="DV" htmlFor="f-dv" required><Input id="f-dv" name="dv" inputMode="numeric" defaultValue={pending ? "" : a.dv} required /></Field>
        <Field label="Representante legal" htmlFor="f-rep"><Input id="f-rep" name="legalRepresentative" defaultValue={a.legalRepresentative ?? ""} /></Field>
        <Field label="Correo de facturación" htmlFor="f-mail" required><Input id="f-mail" name="billingEmail" type="email" defaultValue={a.billingEmail === PENDING_EMAIL ? "" : a.billingEmail} required /></Field>
        <Field label="WhatsApp" htmlFor="f-wa" required><Input id="f-wa" name="whatsapp" inputMode="tel" defaultValue={a.whatsapp === PENDING_WHATSAPP ? "" : a.whatsapp} required /></Field>
        <div className="sm:col-span-2"><button type="submit" className={`${buttonClasses("primary", "sm")} min-h-11`} data-testid="fiscal-save">Guardar datos</button></div>
      </form>
    </details>
  );
}

export default async function AccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const tab = accountTab(one(sp["tab"]));
  const session = await auth();
  let a: Account;
  try {
    a = await api<Account>("clientes", `/accounts/${id}`);
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    // an account billing knows but clientes does not (a dev billing fixture, §17 M13): only its billing tab exists
    if (err instanceof ApiError && err.status === 404 && tab === "facturacion") {
      return (
        <div className="space-y-6">
          <PageHeader title="Cliente" subtitle="Esta cuenta existe solo en facturación." />
          <AccountBillingTab accountId={id} roles={session?.roles ?? []} />
        </div>
      );
    }
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    console.error(`[erp] clientes /accounts/${id}:`, err instanceof Error ? err.message : err);
    return (
      <div className="space-y-6">
        <PageHeader title="Cliente" />
        <ServiceProblem what="Clientes" status={err instanceof ApiError ? err.status : null} />
      </div>
    );
  }
  const counts = tab === "resumen" ? await apiResult<UserCountView[]>("clientes", `/accounts/${id}/user-counts`) : null;
  return (
    <div className="space-y-6">
      <PageHeader title={a.company} subtitle={fiscalPending(a.ruc) ? "RUC pendiente" : `RUC ${a.ruc} DV ${a.dv} · ${a.legalRepresentative ?? ""}`} actions={<><Pill value={a.status === "suspendido" ? "vencida" : a.status} label={a.status === "suspendido" ? "Suspendido por mora" : (CONTRACT_STATUS[a.status] ?? a.status)} /><form action={quoteForAccountAction}><input type="hidden" name="accountId" value={a.id} /><button type="submit" className={buttonClasses("primary", "sm")} data-testid="account-quote">Cotizar</button></form></>} />
      <FiscalPanel a={a} msg={one(sp["fiscal"])} />
      <AccountTabs accountId={a.id} active={tab} />
      <TabContent tab={tab} a={a} roles={session?.roles ?? []} counts={counts} sp={sp} />
    </div>
  );
}
