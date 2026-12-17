import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { auth } from "@/auth";
import { Pill, ServiceProblem } from "@/components/ui";
import { type ApiResult, apiResult, tryApi } from "@/lib/api";
import { MSG_STATUS, STAGES, dateTime, money } from "@/lib/format";
import { type ModuleDef, colorOf, visibleModules } from "@/lib/modules";
import type { ClaimCounts, ContabilidadStatus, FacturacionStatus, HelpdeskStats, IntegracionesStatus, MercadeoStatus } from "@/lib/types";

interface Lead { id: string; stage: string; contactName: string; company: string | null; createdAt: string }
interface Contract { id: string; number: string; status: string; monthlyTotal: string; account: { company: string } }
interface Message { id: string; direction: string; channel: string; toAddr: string; fromAddr: string | null; templateCode: string | null; status: string; at: string; body: string }
interface Flag { key: string; implemented: boolean }
interface QuoteRow { id: string; leadId: string; number: string; status: string; kind?: string; sentAt: string | null; validUntil: string; monthlyTotal: string; total: string; createdAt: string; lead?: { contactName: string; company: string | null } | null }
interface Todo { href: string; title: string; detail: string; tone: "red" | "amber" | "blue" }

const DAY = 86_400_000;
const daysAgo = (iso: string | null, now: number): number => (iso ? Math.floor((now - new Date(iso).getTime()) / DAY) : 0);
const who = (q: QuoteRow): string => q.lead?.company || q.lead?.contactName || q.number;

const NOT_ASKED: ApiResult<never> = { ok: false, status: null, message: "not fetched" };
const OVERDUE_LIMIT = 50;

/**
 * Home = one card per module the user can see (brief §1 "ERP modular"; lib/modules.ts), each with its key figures and
 * the links to its pages, then the recent activity. Every figure comes from the module's own service; a service that
 * is down shows the explicit "no disponible" panel (trap #54) inside its card, never an empty box.
 */
export default async function Dashboard() {
  const session = await auth();
  const modules = visibleModules(session?.roles ?? []);
  const can = (key: string): boolean => modules.some((m) => m.key === key);

  const [leads, quotes, contracts, accounts, messages, helpdesk, integraciones, facturacion, overdue, contabilidad, mercadeo, flags, plans, claims] = await Promise.all([
    tryApi<Lead[]>("ventas", "/leads?limit=200", []),
    tryApi<QuoteRow[]>("ventas", "/quotes", []),
    tryApi<Contract[]>("clientes", "/contracts", []),
    tryApi<{ id: string }[]>("clientes", "/accounts?status=activo", []),
    tryApi<Message[]>("notificaciones", "/messages?limit=8", []),
    apiResult<HelpdeskStats>("mesa", "/stats/helpdesk"),
    can("integraciones") ? apiResult<IntegracionesStatus>("integraciones", "/status") : Promise.resolve(NOT_ASKED),
    can("facturacion") ? apiResult<FacturacionStatus>("facturacion", "/status") : Promise.resolve(NOT_ASKED),
    can("facturacion") ? tryApi<{ id: string }[] | null>("facturacion", `/invoices?overdue=true&limit=${OVERDUE_LIMIT}`, null) : Promise.resolve(null),
    can("contabilidad") ? apiResult<ContabilidadStatus>("contabilidad", "/status") : Promise.resolve(NOT_ASKED),
    can("mercadeo") ? apiResult<MercadeoStatus>("mercadeo", "/status") : Promise.resolve(NOT_ASKED),
    tryApi<Flag[] | null>("catalogo", "/flags", null),
    tryApi<{ code: string }[] | null>("catalogo", "/services", null),
    can("mesa") ? tryApi<ClaimCounts | null>("mesa", "/claims/counts", null) : Promise.resolve(null),
  ]);

  const byStage = Object.keys(STAGES).map((s) => ({ stage: s, n: leads.filter((l) => l.stage === s).length }));
  const openLeads = leads.filter((l) => !["ganado", "perdido"].includes(l.stage)).length;
  const liveContracts = contracts.filter((c) => c.status === "activo" || c.status === "renovado" || c.status === "por_vencer");
  const mrr = liveContracts.reduce((a, c) => a + Number(c.monthlyTotal), 0);
  const failedMessages = messages.filter((m) => m.status === "failed").length;
  const byKey = new Map(modules.map((m) => [m.key, m]));

  // «Hoy»: what needs Pablo today, most urgent first (he runs the company alone)
  const now = Date.now();
  const todo: Todo[] = [];
  // Plan A: WhatsApp waiting for his authorization (admin only; 403 for the rest → none)
  const held = await tryApi<{ id: string }[]>("notificaciones", "/whatsapp/retenidos", []);
  if (held.length > 0) todo.push({ href: "/mensajes", title: `${held.length} WhatsApp por autorizar`, detail: "Mensajes → WhatsApp", tone: "red" });
  if (overdue && overdue.length > 0) todo.push({ href: "/facturacion", title: `${overdue.length}${overdue.length >= OVERDUE_LIMIT ? "+" : ""} facturas vencidas`, detail: "Cobrar", tone: "red" });
  if (helpdesk.ok && helpdesk.data.atRisk > 0) todo.push({ href: "/tickets", title: `${helpdesk.data.atRisk} tickets con el SLA en riesgo`, detail: "Atender primero", tone: "red" });
  for (const q of quotes.filter((x) => x.status === "enviada" && new Date(x.validUntil).getTime() - now < 3 * DAY && new Date(x.validUntil).getTime() > now)) {
    todo.push({ href: `/cotizaciones/${q.id}`, title: `Cotización ${q.number} vence pronto`, detail: `${who(q)} · vence en ${Math.max(0, Math.ceil((new Date(q.validUntil).getTime() - now) / DAY))} días`, tone: "amber" });
  }
  for (const q of quotes.filter((x) => x.status === "enviada" && daysAgo(x.sentAt, now) >= 3)) {
    todo.push({ href: `/cotizaciones/${q.id}`, title: `Seguimiento: ${who(q)}`, detail: `Cotización ${q.number} enviada hace ${daysAgo(q.sentAt, now)} días sin respuesta`, tone: "amber" });
  }
  for (const q of quotes.filter((x) => x.status === "borrador" && (x.kind ?? "plan") === "plan")) {
    todo.push({ href: `/cotizaciones/${q.id}`, title: `Borrador sin enviar: ${who(q)}`, detail: `Cotización ${q.number}`, tone: "blue" });
  }
  const quotedLeads = new Set(quotes.map((q) => q.leadId));
  for (const l of leads.filter((x) => x.stage === "nuevo" && !quotedLeads.has(x.id))) {
    const d = daysAgo(l.createdAt, now);
    todo.push({ href: `/cotizaciones/nueva?lead=${l.id}`, title: `Cotizar a ${l.company || l.contactName}`, detail: d === 0 ? "Lead nuevo de hoy" : `Lead nuevo hace ${d} día${d === 1 ? "" : "s"}`, tone: d >= 1 ? "amber" : "blue" });
  }
  if (helpdesk.ok && helpdesk.data.unassigned > 0) todo.push({ href: "/tickets", title: `${helpdesk.data.unassigned} tickets sin asignar`, detail: "Mesa de ayuda", tone: "blue" });
  const TONE = { red: "border-red-200 bg-red-50", amber: "border-amber-200 bg-amber-50", blue: "border-line bg-white" } as const;

  return (
    <div className="space-y-8">
      <div className="page-head rounded-2xl p-4">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">Inicio</h1>
      </div>

      <section className="space-y-3 rounded-2xl border border-brand/30 bg-brand/5 p-4" aria-labelledby="hoy-title" data-testid="today">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="hoy-title" className="text-lg font-extrabold text-ink">Hoy</h2>
          <div className="flex flex-wrap gap-2">
            <Link href="/cotizaciones/nueva" className="inline-flex min-h-12 items-center rounded-full bg-brand px-6 text-base font-bold text-white hover:bg-brand-dark" data-testid="today-quote">Cotizar</Link>
            <Link href="/clientes/nuevo" className="inline-flex min-h-12 items-center rounded-full border border-line bg-white px-5 text-base font-semibold text-ink hover:border-brand">Nuevo cliente</Link>
            <Link href="/contabilidad/gastos/nuevo" className="inline-flex min-h-12 items-center rounded-full border border-line bg-white px-5 text-base font-semibold text-ink hover:border-brand">Gasto</Link>
          </div>
        </div>
        {todo.length === 0 ? (
          <p className="text-sm text-muted">Nada pendiente. Todo al día.</p>
        ) : (
          <ul className="space-y-2">
            {todo.slice(0, 12).map((t, i) => (
              <li key={i}>
                <Link href={t.href} className={`flex min-h-12 flex-col justify-center rounded-xl border px-4 py-2 hover:border-brand ${TONE[t.tone]}`}>
                  <span className="font-semibold text-ink">{t.title}</span>
                  <span className="text-xs text-muted">{t.detail}</span>
                </Link>
              </li>
            ))}
            {todo.length > 12 ? <li className="text-xs text-muted">y {todo.length - 12} más…</li> : null}
          </ul>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {byKey.has("ventas") ? (
          <ModuleCard m={byKey.get("ventas")!} wide>
            <Figures>
              <Figure label="Leads abiertos" value={openLeads} hint={`${leads.length} en total`} />
              <Figure label="Cotizaciones enviadas" value={quotes.filter((q) => q.status === "enviada").length} hint={`${quotes.filter((q) => q.status === "aceptada").length} aceptadas`} />
              <Figure label="Contratos vigentes" value={liveContracts.length} hint={`${contracts.filter((c) => c.status !== "cancelado").length} sin cancelar`} />
            </Figures>
            <h3 className="mb-2 mt-4 text-sm font-bold">Pipeline</h3>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {byStage.map((s) => (
                <Link key={s.stage} href={`/leads?stage=${s.stage}`} className="rounded-xl border border-line bg-slate-50 p-2 hover:border-brand">
                  <Pill value={s.stage} label={STAGES[s.stage]} />
                  <p className="mt-1 text-xl font-extrabold">{s.n}</p>
                </Link>
              ))}
            </div>
          </ModuleCard>
        ) : null}

        {byKey.has("clientes") ? (
          <ModuleCard m={byKey.get("clientes")!}>
            <Figures>
              <Figure label="Clientes activos" value={accounts.length} />
              <Figure label="Mensualidades contratadas" value={money(mrr.toFixed(2))} hint="ITBMS incluido" />
            </Figures>
          </ModuleCard>
        ) : null}

        {byKey.has("mesa") ? (
          <ModuleCard m={byKey.get("mesa")!} wide>
            <div data-testid="helpdesk-stats">
              {helpdesk.ok ? (
                <Figures cols={6}>
                  <Figure label="Tickets abiertos" value={helpdesk.data.open} />
                  <Figure label="Sin asignar" value={helpdesk.data.unassigned} />
                  <Figure label="SLA en riesgo" value={helpdesk.data.atRisk} />
                  <Figure label="Incumplidos del mes" value={helpdesk.data.breachedThisMonth} />
                  <Figure label="Visitas de hoy" value={helpdesk.data.visitsToday} />
                  <Figure label="Sin llegada marcada" value={helpdesk.data.missingCheckins} />
                </Figures>
              ) : (
                <ServiceProblem what="Mesa de ayuda" status={helpdesk.status} />
              )}
            </div>
            {/* A2: customer claims, 10 business days for the written answer */}
            <Link href="/reclamos" className="mt-4 block rounded-xl border border-line bg-slate-50 p-3 hover:border-brand" data-testid="claims-counter">
              <p className="text-sm font-bold">Reclamos de clientes</p>
              {claims ? (
                <Figures>
                  <Figure label="Abiertos" value={claims.abiertos} />
                  <Figure label="Por vencer" value={claims.por_vencer} hint="3 días hábiles o menos" />
                  <Figure label="Vencidos" value={claims.vencido} hint="sin respuesta escrita" />
                </Figures>
              ) : (
                <p className="text-sm text-muted">No disponible por ahora.</p>
              )}
            </Link>
          </ModuleCard>
        ) : null}

        {byKey.has("integraciones") ? (
          <ModuleCard m={byKey.get("integraciones")!}>
            {integraciones.ok ? (
              <Figures>
                <Figure label="Modo" value={integraciones.data.mode === "real" ? "Real" : "Simulado"} hint={integraciones.data.mode === "real" ? "Vijor NetOps conectado" : "sin Vijor NetOps real"} />
                <Figure label="Clientes sin sincronizar" value={integraciones.data.customers.pendiente + integraciones.data.customers.error} />
                <Figure label="Entregas pendientes" value={integraciones.data.deliveries.pendiente} />
              </Figures>
            ) : (
              <ServiceProblem what="Integraciones" status={integraciones.status} />
            )}
          </ModuleCard>
        ) : null}

        {byKey.has("facturacion") ? (
          <ModuleCard m={byKey.get("facturacion")!}>
            {facturacion.ok ? (
              <Figures>
                <Figure label="Cobros" value={facturacion.data.billingEnabled ? "Activos" : "Apagados"} hint={facturacion.data.billingEnabled ? "emite y cobra cada mes" : "no emite ni cobra todavía"} />
                <Figure label="Facturas vencidas" value={overdue === null ? "—" : overdue.length >= OVERDUE_LIMIT ? `${OVERDUE_LIMIT}+` : overdue.length} />
                <Figure label="Factura electrónica" value={facturacion.data.pacMode === "real" ? "Real" : "Simulada"} hint={`pagos ${facturacion.data.paymentsMode === "real" ? "reales" : "simulados"}`} />
              </Figures>
            ) : (
              <ServiceProblem what="Facturación" status={facturacion.status} />
            )}
          </ModuleCard>
        ) : null}

        {byKey.has("contabilidad") ? (
          <ModuleCard m={byKey.get("contabilidad")!}>
            {contabilidad.ok ? (
              <Figures>
                <Figure label="Meses abiertos" value={contabilidad.data.openPeriods.length} hint={contabilidad.data.lastClosedPeriod ? `último cerrado ${contabilidad.data.lastClosedPeriod}` : "ninguno cerrado aún"} />
                <Figure label="Documentos pendientes" value={contabilidad.data.pendingDocuments} />
                <Figure label="Roles sin cuenta" value={contabilidad.data.unmappedRoles.length} />
              </Figures>
            ) : (
              <ServiceProblem what="Contabilidad" status={contabilidad.status} />
            )}
          </ModuleCard>
        ) : null}

        {byKey.has("mercadeo") ? (
          <ModuleCard m={byKey.get("mercadeo")!}>
            {mercadeo.ok ? (
              <Figures>
                <Figure label="Envíos" value={mercadeo.data.marketingEnabled ? "Activos" : "Apagados"} hint={mercadeo.data.sendWindow} />
                <Figure label="Secuencias activas" value={mercadeo.data.activeSequences} />
                <Figure label="Campañas en curso" value={mercadeo.data.campaignsRunning} />
              </Figures>
            ) : (
              <ServiceProblem what="Mercadeo" status={mercadeo.status} />
            )}
          </ModuleCard>
        ) : null}

        {byKey.has("mensajes") ? (
          <ModuleCard m={byKey.get("mensajes")!}>
            <Figures>
              <Figure label="Últimos mensajes" value={messages.length} hint="se listan abajo" />
              <Figure label="Con error" value={failedMessages} />
            </Figures>
          </ModuleCard>
        ) : null}

        {byKey.has("catalogo") ? (
          <ModuleCard m={byKey.get("catalogo")!}>
            <Figures>
              <Figure label="Promesas publicadas" value={flags ? `${flags.filter((f) => f.implemented).length} de ${flags.length}` : "—"} hint="una promesa se publica solo con su control" />
              <Figure label="Servicios 2027" value={plans ? plans.length : "—"} />
            </Figures>
          </ModuleCard>
        ) : null}
      </div>

      <section>
        <h2 className="mb-3 text-lg font-bold">Actividad reciente</h2>
        <div className="grid gap-6 xl:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-bold">Últimos leads</h3>
            <table className="data">
              <thead><tr><th>Contacto</th><th>Empresa</th><th>Etapa</th><th>Creado</th></tr></thead>
              <tbody>
                {leads.slice(0, 8).map((l) => (
                  <tr key={l.id}>
                    <td><Link href={`/leads/${l.id}`} className="font-medium text-brand hover:underline">{l.contactName}</Link></td>
                    <td>{l.company ?? "—"}</td>
                    <td><Pill value={l.stage} label={STAGES[l.stage]} /></td>
                    <td>{dateTime(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-bold">Últimos mensajes</h3>
            <table className="data">
              <thead><tr><th>Cuándo</th><th>Canal</th><th>Para / de</th><th>Plantilla</th><th>Estado</th></tr></thead>
              <tbody>
                {messages.map((m) => (
                  <tr key={m.id}>
                    <td>{dateTime(m.at)}</td>
                    <td>{m.channel}</td>
                    <td>{m.direction === "out" ? m.toAddr : `de ${m.fromAddr ?? ""}`}</td>
                    <td>{m.templateCode ?? (m.direction === "in" ? m.body.slice(0, 40) : "—")}</td>
                    <td><Pill value={m.status} label={MSG_STATUS[m.status]} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Link href="/mensajes" className="mt-2 inline-block text-sm text-brand hover:underline">Ver todos</Link>
          </div>
        </div>
      </section>
    </div>
  );
}

/** One module: its name (a link to its first page), what it does, its figures and the links to its pages. */
function ModuleCard({ m, wide = false, children }: { m: ModuleDef; wide?: boolean; children: ReactNode }) {
  const first = m.pages[0]!;
  return (
    <section
      data-testid={`module-${m.key}`}
      aria-labelledby={`module-${m.key}-title`}
      className={`flex flex-col rounded-2xl border border-t-4 border-line bg-white p-5 ${wide ? "md:col-span-2" : ""}`}
      style={{ "--accent": colorOf(m.key), borderTopColor: "var(--accent)" } as CSSProperties}
    >
      <div className="mb-4">
        <h2 id={`module-${m.key}-title`} className="text-lg font-extrabold text-ink">
          <Link href={first.href} className="accent-text hover:underline">
            {m.label}
          </Link>
        </h2>
        <p className="mt-0.5 text-xs text-muted">{m.description}</p>
      </div>
      <div className="flex-1">{children}</div>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
        {m.pages.map((p) => (
          <Link key={p.href} href={p.href} className="accent-text inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold hover:opacity-80 md:min-h-8 md:text-xs"
            style={{ background: "color-mix(in srgb, var(--accent) 12%, white)" }}>
            {p.label}
          </Link>
        ))}
      </div>
    </section>
  );
}

function Figures({ cols = 3, children }: { cols?: 2 | 3 | 6; children: ReactNode }) {
  const grid = cols === 6 ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6" : cols === 2 ? "grid-cols-2" : "grid-cols-3";
  return <dl className={`grid gap-3 ${grid}`}>{children}</dl>;
}

function Figure({ label, value, hint }: { label: string; value: string | number; hint?: string | undefined }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className="accent-text mt-0.5 text-2xl font-extrabold">{value}</dd>
      {hint ? <dd className="text-xs text-muted">{hint}</dd> : null}
    </div>
  );
}
