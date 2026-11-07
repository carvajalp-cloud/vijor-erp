import Link from "next/link";

import { Pill } from "@/components/ui";
import { CREDIT_NOTE_REASON, CREDIT_NOTE_STATUS, DUNNING_STEP, INVOICE_KIND, date, dueLabel, invoiceStatusLabel, money, periodLabel, shortTime } from "@/lib/format";
import type { CreditNoteView, InvoiceListItem } from "@/lib/types";

/** The status pill of an invoice ("Vencida (N días)" while overdue) and "Prueba" when the PAC is simulated (§10.1). */
export function InvoiceStatusPills({ inv }: { inv: Pick<InvoiceListItem, "status" | "overdueDays" | "balance" | "pacSimulated"> }) {
  const s = invoiceStatusLabel(inv);
  return (
    <span className="flex flex-wrap gap-1">
      <Pill value={s.tone} label={s.label} />
      {inv.pacSimulated ? <Pill value="simulado" label="Prueba" /> : null}
    </span>
  );
}

/** Facturas: Número · Cliente · Tipo · Período · Total · Saldo · Estado · Vence. `showCompany` false on the account tab. */
export function InvoiceTable({ rows, showCompany = true }: { rows: InvoiceListItem[]; showCompany?: boolean }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="invoices-table">
        <thead>
          <tr>
            <th>Número</th>
            {showCompany ? <th>Cliente</th> : null}
            <th>Tipo</th>
            <th>Período</th>
            <th>Total</th>
            <th>Saldo</th>
            <th>Estado</th>
            <th>Vence</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-testid="invoice-row">
              <td className="whitespace-nowrap">
                <Link href={`/facturacion/${r.id}`} className="font-medium text-brand hover:underline">{r.number}</Link>
              </td>
              {showCompany ? (
                <td>
                  <Link href={`/clientes/${r.accountId}?tab=facturacion`} className="hover:underline">{r.company ?? "—"}</Link>
                </td>
              ) : null}
              <td>{INVOICE_KIND[r.kind] ?? r.kind}</td>
              <td>{r.period ? periodLabel(r.period) : "—"}</td>
              <td className="whitespace-nowrap">{money(r.total)}</td>
              <td className="whitespace-nowrap">{money(r.balance)}</td>
              <td><InvoiceStatusPills inv={r} /></td>
              <td className="whitespace-nowrap">{dueLabel(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Cobranza (`overdue=true`): días vencida, próximo paso, aviso entregado, pausada, cuenta suspendida. */
export function CollectionsTable({ rows }: { rows: InvoiceListItem[] }) {
  const yesNo = (v: boolean | undefined) => (v === undefined ? "—" : v ? "Sí" : "No");
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="collections-table">
        <thead>
          <tr><th>Factura</th><th>Cliente</th><th>Saldo</th><th>Días vencida</th><th>Próximo paso</th><th>Aviso entregado</th><th>Pausada</th><th>Cuenta suspendida</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap">
                <Link href={`/facturacion/${r.id}`} className="font-medium text-brand hover:underline">{r.number}</Link>
                <span className="block text-xs text-muted">Vence {dueLabel(r)}</span>
              </td>
              <td><Link href={`/clientes/${r.accountId}?tab=facturacion`} className="hover:underline">{r.company ?? "—"}</Link></td>
              <td className="whitespace-nowrap">{money(r.balance)}</td>
              <td>{r.overdueDays}</td>
              <td>{r.dunning?.nextStep ? `${DUNNING_STEP[r.dunning.nextStep.step] ?? r.dunning.nextStep.step} · ${shortTime(r.dunning.nextStep.at)}` : "—"}</td>
              <td>{!r.dunning?.steps.includes("aviso_15") ? "—" : r.dunning.noticeSentAt ? `Sí · ${date(r.dunning.noticeSentAt)}` : "No"}</td>
              <td>{yesNo(r.dunningPaused)}</td>
              <td>{r.accountSuspended ? <Pill value="vencida" label="Suspendida" /> : yesNo(r.accountSuspended)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CreditNoteTable({ rows, showCompany = true }: { rows: CreditNoteView[]; showCompany?: boolean }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="credit-notes-table">
        <thead>
          <tr><th>Número</th>{showCompany ? <th>Cliente</th> : null}<th>Factura</th><th>Motivo</th><th>Total</th><th>Estado</th><th>Emitida</th></tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id}>
              <td className="whitespace-nowrap font-medium">{n.number}</td>
              {showCompany ? <td>{n.company ? <Link href={`/clientes/${n.accountId}?tab=facturacion`} className="hover:underline">{n.company}</Link> : "—"}</td> : null}
              <td><Link href={`/facturacion/${n.invoiceId}`} className="text-brand hover:underline">{n.invoiceNumber ?? "Ver factura"}</Link></td>
              <td>{CREDIT_NOTE_REASON[n.reason] ?? n.reason}</td>
              <td className="whitespace-nowrap">{money(n.total)}</td>
              <td>
                <span className="flex flex-wrap gap-1">
                  <Pill value={n.status === "emitida" ? "enviada" : n.status} label={CREDIT_NOTE_STATUS[n.status] ?? n.status} />
                  {n.pacSimulated ? <Pill value="simulado" label="Prueba" /> : null}
                </span>
              </td>
              <td>{date(n.issuedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
