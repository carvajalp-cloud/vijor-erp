import { buttonClasses } from "@vijor/ui";

import type { InvoicePublic } from "@/documentos/lib/facturacion";
import { money, ratePercent } from "@/documentos/lib/format";
import { t } from "@/documentos/lib/t";

/** "-12.50" → "−$12.50": amounts come as decimal strings from facturacion; the UI only formats them. */
function signed(amount: string): string {
  return amount.startsWith("-") ? `−${money(amount.slice(1))}` : money(amount);
}

function hasCents(amount: string): boolean {
  return /[1-9]/.test(amount);
}

/** The customer's invoice: lines, totals, CUFE with the DGI query link, PDF and credit notes (F10.2). Amounts only displayed. */
export function BillingInvoiceDetail({ invoice, id, token }: { invoice: InvoicePublic; id: string; token: string }) {
  const b = t.billing.invoice;
  const base = `/api/facturas/${id}?token=${token}`;
  return (
    <div className="space-y-8">
      {invoice.pacSimulated ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900" data-testid="invoice-test">
          {b.test}
        </p>
      ) : null}

      <div>
        <h2 className="text-xl font-bold text-ink">{b.lines}</h2>
        <table className="mt-3 w-full text-sm" data-testid="invoice-lines">
          <tbody>
            {invoice.lines.map((l, i) => (
              <tr key={i} className="border-b border-line">
                <td className="py-3 pr-4">{l.description}</td>
                <td className="py-3 text-right whitespace-nowrap">{signed(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="mt-6 ml-auto max-w-sm space-y-1 text-sm" data-testid="invoice-totals">
          <div className="flex justify-between">
            <dt className="text-muted">{b.subtotal}</dt>
            <dd>{signed(invoice.subtotal)}</dd>
          </div>
          {hasCents(invoice.discount) ? (
            <div className="flex justify-between">
              <dt className="text-muted">{b.discount}</dt>
              <dd>{invoice.discount.startsWith("-") ? signed(invoice.discount) : `−${money(invoice.discount)}`}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-muted">{b.itbms.replace("{rate}", ratePercent(invoice.itbmsRate))}</dt>
            <dd>{signed(invoice.itbms)}</dd>
          </div>
          <div className="flex justify-between border-t border-line pt-2 text-base font-bold text-brand-dark">
            <dt>{b.total}</dt>
            <dd data-testid="invoice-total">{signed(invoice.total)}</dd>
          </div>
          <div className="flex justify-between text-base font-semibold">
            <dt>{b.balance}</dt>
            <dd data-testid="invoice-balance">{signed(invoice.balance)}</dd>
          </div>
        </dl>
      </div>

      {invoice.cufe ? (
        <div className="rounded-lg border border-line p-4 text-sm" data-testid="invoice-cufe">
          <p className="text-muted">{b.cufe}</p>
          <p className="mt-1 font-mono break-all text-ink">{invoice.cufe}</p>
          {invoice.qrUrl ? (
            <a href={invoice.qrUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block font-semibold text-brand-dark underline">
              {b.dgi}
            </a>
          ) : null}
        </div>
      ) : null}

      <a href={`${base}&accion=pdf`} target="_blank" rel="noopener" className={buttonClasses("secondary", "md")} data-testid="invoice-pdf">
        {b.pdf}
      </a>

      {invoice.creditNotes.length > 0 ? (
        <div data-testid="invoice-credit-notes">
          <h2 className="text-xl font-bold text-ink">{b.creditNotes}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {invoice.creditNotes.map((nc) => (
              <li key={nc.id} className="flex items-center justify-between gap-4 border-b border-line pb-2">
                <span>
                  {nc.number}
                  {nc.total ? <span className="ml-2 text-muted">{signed(nc.total)}</span> : null}
                </span>
                <a href={`${base}&accion=pdf_nc&nc=${nc.id}`} target="_blank" rel="noopener" className="font-semibold text-brand-dark underline">
                  {b.pdf}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
