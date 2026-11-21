import { Field, Input, Select } from "@vijor/ui";
import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { BillingBanners } from "@/components/billing-status";
import { CreditNoteTable, InvoiceTable } from "@/components/billing-tables";
import { ContractCancelForm } from "@/components/contract-cancel-form";
import { Banner, Panel, Pill, ResultRows, ServiceProblem } from "@/components/ui";
import { addCarrierCreditAction, deactivateMethodAction, paymentSetupAction, reactivateAccountAction } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import {
  BREACH_IGNORED,
  BREACH_KIND,
  COMPONENT_STATUS,
  CONTRACT_EXIT,
  GATEWAY,
  METHOD_STATUS,
  SUBSCRIPTION_STATUS,
  SUBSCRIPTION_WARNING,
  TERMINATION_REASON,
  contractKindLabel,
  date,
  dateTime,
  money,
  periodLabel,
} from "@/lib/format";
import { qs } from "@/lib/params";
import { hasRole } from "@/lib/roles";
import type { AccountBilling, BillingBreachView, CarrierCreditView, CreditNoteView, FacturacionStatus, InvoiceListItem, PriceTermsView, SlaExitView, SubscriptionView } from "@/lib/types";

const WB: readonly string[] = ["admin", "contador"];

/** "Precios firmados (congelados)": the contract's price_terms snapshot, the only source billing reads (A1, §10.1). */
function FrozenPrices({ pt }: { pt: PriceTermsView }) {
  const rows: [string, string][] = [];
  if (pt.supportPlan) rows.push([`Plan ${pt.supportPlan.name} (hasta ${pt.supportPlan.maxUsers} usuarios, ${pt.supportPlan.visitsIncluded} visita(s)/mes)`, `${money(pt.supportPlan.price)} al mes`]);
  if (pt.internetPlan) rows.push([pt.internetPlan.name, `${money(pt.internetPlan.pricePerSite)} por sede al mes`]);
  for (const l of pt.internetLinks ?? []) rows.push([`Enlace de internet (reventa) · ${l.site} · ${l.speedMbps} Mbps, ${l.carrier}`, `${money(l.monthlyPrice)} al mes`]);
  if (pt.extraUserPrice) rows.push(["Usuario adicional", `${money(pt.extraUserPrice)} al mes`]);
  if (pt.extraVisitPrice) rows.push(["Visita adicional", money(pt.extraVisitPrice)]);
  if (pt.installationValue) rows.push(["Instalación", pt.installationWaived ? `${money(pt.installationValue)} (bonificada)` : money(pt.installationValue)]);
  if (pt.comboPercent) rows.push(["Descuento combo con Conecta", `${pt.comboPercent} %`]);
  if (pt.slaCreditPercent) rows.push(["Crédito por incumplimiento del tiempo de atención", `${pt.slaCreditPercent} % por ticket${pt.slaCreditCapPercent ? ` (tope ${pt.slaCreditCapPercent} %)` : ""}`]);
  rows.push(["ITBMS", `${(Number(pt.itbmsRate) * 100).toLocaleString("es-PA")} %`]);
  return (
    <div className="mt-3" data-testid="frozen-prices">
      <p className="text-sm font-semibold">Precios firmados (congelados)</p>
      <table className="data mt-1">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}><td>{k}</td><td className="whitespace-nowrap">{v}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">Precios del {date(pt.pricedAt)}, más ITBMS. Un cambio en el catálogo no los modifica.</p>
    </div>
  );
}

function Subscription({ s, accountId, isAdmin }: { s: SubscriptionView; accountId: string; isAdmin: boolean }) {
  const t = s.termination;
  return (
    <div className="rounded-xl border border-line p-4 text-sm" data-testid="subscription">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">Contrato {s.contractNumber ?? "—"}</p>
        <Pill value={s.status === "activa" ? "activo" : s.status === "terminada" ? "cancelado" : "pendiente"} label={SUBSCRIPTION_STATUS[s.status] ?? s.status} />
      </div>
      <p className="text-xs text-muted">
        {dateTime(s.startAt)} → {dateTime(s.endAt)} · {s.termMonths} meses{s.renewedCount > 0 ? ` · renovado ${s.renewedCount} vez/veces` : ""} · plantilla {s.templateVersion ?? "—"}
      </p>
      {s.warning ? (
        <p className="mt-2 rounded-md bg-amber-50 p-2 text-amber-900" data-testid="subscription-warning">{SUBSCRIPTION_WARNING[s.warning] ?? s.warning}</p>
      ) : null}
      {s.priceTerms ? <FrozenPrices pt={s.priceTerms} /> : <p className="mt-2 text-muted">El contrato no tiene precios firmados: se factura a mano.</p>}
      <table className="data mt-3">
        <thead><tr><th>Servicio</th><th>Usuarios / sedes</th><th>Estado</th><th>Fin</th></tr></thead>
        <tbody>
          {s.components.map((c) => (
            <tr key={c.id}>
              <td>{contractKindLabel(c.kind)} · {c.planName}</td>
              <td>{c.kind === "soporte" ? `${c.contractUsers} usuarios` : c.kind === "productos" ? "—" : c.sites.join(", ") || "—"}</td>
              <td>{COMPONENT_STATUS[c.status] ?? c.status}{c.exit ? ` · ${CONTRACT_EXIT[c.exit] ?? c.exit}` : ""}</td>
              <td>{c.effectiveEndAt ? dateTime(c.effectiveEndAt) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {isAdmin
        ? s.components
            .filter((c) => c.status === "activo" && !c.exit)
            .map((c) => (
              <details key={c.id} className="mt-2" data-testid="component-cancel">
                <summary className="flex min-h-12 cursor-pointer items-center font-medium text-brand">Calcular terminación anticipada · {contractKindLabel(c.kind)}</summary>
                <ContractCancelForm contractId={c.contractId} accountId={accountId} isAdmin={isAdmin} />
              </details>
            ))
        : null}
      {t ? (
        <div className="mt-3 space-y-1" data-testid="termination">
          <p>
            Terminación ({CONTRACT_EXIT[t.exit] ?? t.exit}) efectiva {dateTime(t.effectiveAt)}:{" "}
            {Number(t.charge) > 0 ? `cargo ${money(t.charge)} (${t.monthsLeft} meses)` : `sin cargo: ${TERMINATION_REASON[t.reason] ?? t.reason}`}
          </p>
          {t.warning === "salida_sla_no_verificada" ? <p className="text-amber-900">Salida por SLA no verificada: se aplicó el cargo por terminación anticipada.</p> : null}
          {t.slaCreditUnapplied && Number(t.slaCreditUnapplied) > 0 ? (
            <p className="text-amber-900" data-testid="sla-credit-unapplied">Crédito por tiempo de atención sin aplicar: {money(t.slaCreditUnapplied)} (devolver por transferencia).</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function slaExitText(x: SlaExitView): string {
  return x.eligible && x.until ? `Salida por SLA: disponible hasta ${date(x.until)} (${x.count90} incumplimientos en 90 días)` : "Salida por SLA: no disponible";
}

/** The "Facturación" tab of /clientes/[id] (§10.1). */
export async function AccountBillingTab({ accountId, roles }: { accountId: string; roles: string[] }) {
  const [status, billing, invoices, notes, breaches, carrierCredits] = await Promise.all([
    apiResult<FacturacionStatus>("facturacion", "/status"),
    apiResult<AccountBilling>("facturacion", `/accounts/${accountId}/billing`),
    apiResult<InvoiceListItem[]>("facturacion", `/invoices${qs({ accountId, limit: 50 })}`),
    apiResult<CreditNoteView[]>("facturacion", `/credit-notes${qs({ accountId })}`),
    apiResult<BillingBreachView[]>("facturacion", `/sla-breaches${qs({ accountId })}`),
    apiResult<CarrierCreditView[]>("facturacion", `/accounts/${accountId}/carrier-credits`),
  ]);
  if (!status.ok) return <BillingBanners status={status} />;
  if (!billing.ok) {
    return (
      <div className="space-y-4">
        <BillingBanners status={status} />
        {billing.status === 404 ? <p className="text-sm text-muted">Facturación todavía no tiene esta cuenta.</p> : <ServiceProblem what="Facturación" status={billing.status} />}
      </div>
    );
  }
  const b = billing.data;
  const isAdmin = roles.includes("admin");
  const canWrite = hasRole(roles, WB);
  // A2: sites with a link resold by Vijor (the carrier-credit form appears only when there is one)
  const linkSites = [...new Set(b.subscriptions.flatMap((s) => (s.priceTerms?.internetLinks ?? []).map((l) => l.site)))];
  return (
    <div className="space-y-6" data-testid="tab-facturacion">
      <BillingBanners status={status} />
      {b.suspension ? (
        <Banner tone="danger" testId="account-suspended">
          <p className="font-semibold">Servicio suspendido por mora desde {dateTime(b.suspension.suspendedAt)}</p>
          {isAdmin ? (
            <ActionForm action={reactivateAccountAction} submitLabel="Reactivar" variant="secondary" className="mt-3 space-y-2" confirm="¿Reactivar la cuenta sin que se haya pagado?">
              <input type="hidden" name="accountId" value={accountId} />
              <Field label="Motivo" htmlFor="react-reason">
                <Input id="react-reason" name="reason" required minLength={5} maxLength={300} />
              </Field>
            </ActionForm>
          ) : null}
        </Banner>
      ) : null}
      <Panel title="Suscripciones" testId="billing-subscriptions">
        <p className="mt-1 text-sm">Saldo pendiente: <span className="font-bold">{money(b.balance)}</span></p>
        <p className="mt-1 text-sm" data-testid="sla-exit">{slaExitText(b.slaExit)}</p>
        <div className="mt-3 space-y-3">
          {b.subscriptions.length === 0 ? <p className="text-sm text-muted">Sin suscripciones.</p> : b.subscriptions.map((s) => <Subscription key={s.id} s={s} accountId={accountId} isAdmin={isAdmin} />)}
        </div>
      </Panel>
      <Panel title="Medios de pago" testId="billing-methods">
        {b.methods.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Sin medios de pago registrados.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {b.methods.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2">
                <span>{m.label}</span>
                <span className="text-muted">· {GATEWAY[m.gateway] ?? m.gateway}{m.isDefault ? " · principal" : ""}{m.simulated ? " · de prueba" : ""}</span>
                <Pill value={m.status === "activo" ? "activo" : m.status === "fallido" ? "failed" : "anulada"} label={METHOD_STATUS[m.status] ?? m.status} />
                {isAdmin && m.status === "activo" ? (
                  <ActionForm action={deactivateMethodAction} submitLabel="Desactivar" variant="ghost" confirm="¿Desactivar este medio de pago?">
                    <input type="hidden" name="id" value={m.id} />
                    <input type="hidden" name="accountId" value={accountId} />
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {b.openSetups.length > 0 ? (
          <p className="mt-2 text-xs text-muted">Enlace(s) de registro pendientes: {b.openSetups.map((s) => `vence ${dateTime(s.expiresAt)}`).join(" · ")}</p>
        ) : null}
        {canWrite ? (
          <ActionForm action={paymentSetupAction} submitLabel="Enviar enlace para registrar medio de pago" variant="secondary" className="mt-3">
            <input type="hidden" name="accountId" value={accountId} />
          </ActionForm>
        ) : null}
      </Panel>
      <Panel title="Facturas" testId="billing-invoices">
        <ResultRows result={invoices} what="Facturación" empty="Todavía no hay facturas." limit={50} more="Se muestran las 50 más recientes: la lista completa está en Facturación.">
          {(rows) => <InvoiceTable rows={rows} showCompany={false} />}
        </ResultRows>
      </Panel>
      <Panel title="Notas de crédito" testId="billing-credit-notes">
        <ResultRows result={notes} what="Facturación" empty="Sin notas de crédito.">
          {(rows) => <CreditNoteTable rows={rows} showCompany={false} />}
        </ResultRows>
      </Panel>
      {linkSites.length > 0 ? (
        <Panel title="Créditos del operador" testId="billing-carrier-credits">
          <p className="mt-1 text-sm text-muted">Lo que el operador reconozca por fallas de un enlace de reventa se descuenta en la próxima factura, hasta la mensualidad del enlace de esa sede. Vijor no da créditos propios por el enlace.</p>
          <ResultRows result={carrierCredits} what="Facturación" empty="Sin créditos del operador registrados.">
            {(rows) => (
              <ul className="mt-3 space-y-2 text-sm">
                {rows.map((r) => (
                  <li key={r.id} className="rounded-lg border border-line p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{r.site} · {money(r.amount)}{r.capped ? ` (de ${money(r.recognizedAmount)})` : ""}</span>
                      <Pill value={r.status === "aplicado" ? "activo" : "pendiente"} label={r.status === "aplicado" ? "Aplicado" : "En la próxima factura"} />
                    </div>
                    <p className="text-xs text-muted">Ref. {r.reference} · reconocido el {date(`${r.recognizedOn}T17:00:00Z`)}</p>
                  </li>
                ))}
              </ul>
            )}
          </ResultRows>
          {canWrite ? (
            <ActionForm action={addCarrierCreditAction} submitLabel="Registrar crédito del operador" className="mt-4 space-y-3 border-t border-line pt-4">
              <input type="hidden" name="accountId" value={accountId} />
              <Field label="Sede" htmlFor="cc-site">
                <Select id="cc-site" name="site" buttons="always" defaultValue={linkSites[0]}>
                  {linkSites.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Monto que reconoció el operador" htmlFor="cc-amount">
                  <Input id="cc-amount" name="amount" inputMode="decimal" required placeholder="20.00" />
                </Field>
                <Field label="Referencia del operador" htmlFor="cc-ref">
                  <Input id="cc-ref" name="reference" required minLength={2} maxLength={200} />
                </Field>
                <Field label="Fecha en que lo reconoció" htmlFor="cc-date">
                  <Input id="cc-date" name="recognizedOn" type="date" required />
                </Field>
              </div>
            </ActionForm>
          ) : null}
        </Panel>
      ) : null}
      <Panel title="Incumplimientos de tiempos y créditos" testId="billing-breaches">
        <ResultRows result={breaches} what="Facturación" empty="Sin incumplimientos registrados.">
          {(rows) => (
            <div className="mt-3 overflow-x-auto">
              <table className="data">
                <thead><tr><th>Ticket</th><th>Período</th><th>Tipo</th><th>Crédito</th><th>Aplicado</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.ticketId}>
                      <td><Link href={`/tickets/${r.ticketId}`} className="font-medium text-brand hover:underline">{r.number}</Link></td>
                      <td>{periodLabel(r.period)}</td>
                      <td>{r.kinds.map((k) => BREACH_KIND[k] ?? k).join(", ")}</td>
                      <td>{r.ignoredReason ? `Sin crédito: ${BREACH_IGNORED[r.ignoredReason] ?? r.ignoredReason}` : r.creditAmount ? money(r.creditAmount) : "se calcula en la próxima factura"}</td>
                      <td>{money(r.creditApplied)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ResultRows>
      </Panel>
    </div>
  );
}

