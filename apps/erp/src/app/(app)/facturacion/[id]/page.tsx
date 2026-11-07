import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { auth } from "@/auth";
import { CopyCustomerLink } from "@/components/billing-copy-link";
import { InvoiceActions } from "@/components/billing-invoice-actions";
import { BillingBanners } from "@/components/billing-status";
import { CreditNoteTable, InvoiceStatusPills } from "@/components/billing-tables";
import { PageHeader, Panel, Pill, ServiceProblem } from "@/components/ui";
import { ApiError, api, apiResult, isNextControlFlow } from "@/lib/api";
import {
  DUNNING_STEP,
  INVOICE_KIND,
  PAC_STATUS,
  PAYMENT_CHANNEL,
  PAYMENT_KIND,
  PAYMENT_STATUS,
  PAYMENT_TONE,
  dateTime,
  dueLabel,
  money,
  periodLabel,
} from "@/lib/format";
import { isUuid } from "@/lib/params";
import { hasRole } from "@/lib/roles";
import type { DunningStepView, FacturacionStatus, InvoiceDetail, NoticeChannel } from "@/lib/types";

const WB: readonly string[] = ["admin", "contador"];

function Item({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function noticeText(c: NoticeChannel | undefined): string {
  if (!c) return "pendiente";
  return `${c.source === "constancia" ? "constancia del personal" : "enviado"} ${dateTime(c.at)}${c.note ? ` — ${c.note}` : ""}`;
}

function DunningRow({ d }: { d: DunningStepView }) {
  return (
    <tr>
      <td>{DUNNING_STEP[d.step] ?? d.step}</td>
      <td>{dateTime(d.doneAt)}</td>
      <td>
        {d.step === "aviso_15" ? (
          <span className="text-xs">
            WhatsApp: {noticeText(d.noticeChannels.whatsapp)}
            <br />
            Correo: {noticeText(d.noticeChannels.email)}
            <br />
            {d.noticeSentAt ? `Aviso entregado en los dos canales: ${dateTime(d.noticeSentAt)}` : "Aviso todavía sin entregar en los dos canales"}
          </span>
        ) : (
          "—"
        )}
      </td>
    </tr>
  );
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [session, status] = await Promise.all([auth(), apiResult<FacturacionStatus>("facturacion", "/status")]);
  let inv: InvoiceDetail;
  try {
    inv = await api<InvoiceDetail>("facturacion", `/invoices/${id}`);
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    console.error(`[erp] facturacion /invoices/${id}:`, err instanceof Error ? err.message : err);
    return (
      <div className="space-y-6">
        <PageHeader title="Factura" />
        <BillingBanners status={status} />
        {status.ok ? <ServiceProblem what="Facturación" status={err instanceof ApiError ? err.status : null} /> : null}
      </div>
    );
  }
  const canWrite = hasRole(session?.roles, WB);
  return (
    <div className="space-y-6">
      <PageHeader
        title={`Factura ${inv.number}`}
        subtitle={`${inv.company ?? "—"} · ${INVOICE_KIND[inv.kind] ?? inv.kind}${inv.period ? ` · ${periodLabel(inv.period)}` : ""}`}
        actions={<InvoiceStatusPills inv={inv} />}
      />
      <BillingBanners status={status} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Panel title="Resumen" testId="invoice-header">
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <Item label="Número">{inv.number}</Item>
              <Item label="Cliente"><Link href={`/clientes/${inv.accountId}?tab=facturacion`} className="text-brand hover:underline">{inv.company ?? "—"}</Link></Item>
              <Item label="CUFE" wide><span className="break-all font-mono text-xs" data-testid="invoice-cufe">{inv.cufe ?? "—"}</span></Item>
              <Item label="Saldo"><span data-testid="invoice-balance">{money(inv.balance)}</span></Item>
              <Item label="Vence">{dueLabel(inv)}</Item>
              <Item label="Emitida">{dateTime(inv.issuedAt)}</Item>
              {inv.firstInvoice ? <Item label="Garantía del primer mes">{inv.guaranteeUntil ? `hasta ${dateTime(inv.guaranteeUntil)}` : "primera factura"}</Item> : null}
            </dl>
          </Panel>
          <Panel title="Detalle" testId="invoice-lines">
            <div className="mt-3 overflow-x-auto">
              <table className="data">
                <thead>
                  <tr><th>Descripción</th><th>Cantidad</th><th>Precio</th><th>Importe</th></tr>
                </thead>
                <tbody>
                  {inv.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.description}
                        {l.period ? <span className="block text-xs text-muted">{periodLabel(l.period)}</span> : null}
                        {l.creditedAmount && Number(l.creditedAmount) !== 0 ? <span className="block text-xs text-muted">Acreditado: {money(l.creditedAmount)}</span> : null}
                      </td>
                      <td>{Number(l.qty).toLocaleString("es-PA", { maximumFractionDigits: 4 })}</td>
                      <td className="whitespace-nowrap">{money(l.unitPrice)}</td>
                      <td className="whitespace-nowrap">{money(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="mt-4 grid max-w-xs gap-1 text-sm sm:ml-auto" data-testid="invoice-totals">
              <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd>{money(inv.subtotal)}</dd></div>
              {Number(inv.discount) !== 0 ? <div className="flex justify-between"><dt className="text-muted">Descuento</dt><dd>−{money(inv.discount)}</dd></div> : null}
              <div className="flex justify-between"><dt className="text-muted">Base imponible</dt><dd>{money(inv.taxable)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">ITBMS ({(Number(inv.itbmsRate) * 100).toLocaleString("es-PA")} %)</dt><dd>{money(inv.itbms)}</dd></div>
              <div className="flex justify-between font-bold"><dt>Total</dt><dd>{money(inv.total)}</dd></div>
            </dl>
          </Panel>
          <Panel title="Pagos" testId="invoice-payments">
            {inv.payments.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Sin pagos todavía.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="data">
                  <thead>
                    <tr><th>Fecha</th><th>Canal</th><th>Intento</th><th>Estado</th><th>Monto</th><th>Comisión estimada</th></tr>
                  </thead>
                  <tbody>
                    {inv.payments.map((p) => (
                      <tr key={p.id}>
                        <td>{dateTime(p.settledAt ?? p.requestedAt)}</td>
                        <td>
                          {PAYMENT_CHANNEL[p.channel] ?? p.channel}
                          <span className="block text-xs text-muted">{PAYMENT_KIND[p.kind] ?? p.kind}{p.reference ? ` · ${p.reference}` : ""}</span>
                        </td>
                        <td>{p.attempt > 0 ? p.attempt : "—"}</td>
                        <td>
                          <Pill value={PAYMENT_TONE[p.status] ?? p.status} label={PAYMENT_STATUS[p.status] ?? p.status} />
                          {p.errorMessage ? <span className="block text-xs text-red-700">{p.errorMessage}</span> : null}
                        </td>
                        <td className="whitespace-nowrap">{money(p.amount)}</td>
                        <td className="whitespace-nowrap">{p.feeEstimated ? money(p.feeEstimated) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <Panel title="Cobranza" testId="invoice-dunning">
            <p className="mt-1 text-sm text-muted">
              Intentos de cobro: {inv.charge.attempts}
              {inv.charge.nextChargeAt ? ` · próximo intento ${dateTime(inv.charge.nextChargeAt)}` : ""}
              {inv.dunningPaused ? ` · cobranza pausada${inv.dunningPauseReason ? `: ${inv.dunningPauseReason}` : ""}` : ""}
            </p>
            {inv.dunningSteps.length > 0 ? (
              <div className="mt-3 overflow-x-auto">
                <table className="data">
                  <thead><tr><th>Paso</th><th>Hecho</th><th>Aviso</th></tr></thead>
                  <tbody>{inv.dunningSteps.map((d) => <DunningRow key={d.step} d={d} />)}</tbody>
                </table>
              </div>
            ) : null}
          </Panel>
          <Panel title="Notas de crédito">
            {inv.creditNotes.length === 0 ? <p className="mt-2 text-sm text-muted">Sin notas de crédito.</p> : <CreditNoteTable rows={inv.creditNotes} showCompany={false} />}
            {inv.creditNotes.length > 0 ? (
              <ul className="mt-2 text-xs">
                {inv.creditNotes.map((n) => (
                  <li key={n.id}><a href={`/facturacion/notas/${n.id}/pdf`} className="text-brand hover:underline">PDF {n.number}</a></li>
                ))}
              </ul>
            ) : null}
          </Panel>
        </div>
        <aside className="space-y-4">
          <Panel title="Facturación electrónica (DGI)" testId="invoice-pac">
            <dl className="mt-3 space-y-2 text-sm">
              <Item label="Estado">{PAC_STATUS[inv.pac.status] ?? inv.pac.status}{inv.pac.simulated ? " · prueba, sin validez fiscal" : ""}</Item>
              {inv.pac.fiscalNumber ? <Item label="Número fiscal">{inv.pac.fiscalNumber}</Item> : null}
              <Item label="Protocolo"><span className="break-all font-mono text-xs">{inv.pac.protocol ?? "—"}</span></Item>
              <Item label="Consulta">{inv.pac.qrUrl ? <a href={inv.pac.qrUrl} target="_blank" rel="noopener" className="break-all text-brand hover:underline">{inv.pac.qrUrl}</a> : "—"}</Item>
              {inv.pac.error?.message ? <Item label="Motivo del rechazo"><span className="text-red-700">{inv.pac.error.code ? `${inv.pac.error.code}: ` : ""}{inv.pac.error.message}</span></Item> : null}
            </dl>
          </Panel>
          <Panel title="Documentos">
            <div className="mt-3 space-y-3 text-sm">
              <a href={`/facturacion/${inv.id}/pdf`} className="font-medium text-brand hover:underline" target="_blank" rel="noopener">Descargar PDF</a>
              <CopyCustomerLink url={inv.publicUrl} />
            </div>
          </Panel>
          {canWrite ? <InvoiceActions inv={inv} /> : null}
        </aside>
      </div>
    </div>
  );
}
