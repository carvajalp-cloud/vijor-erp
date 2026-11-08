import { buttonClasses } from "@vijor/ui";

import { PaymentSetupButton } from "@/components/payment-setup-button";
import { Empty, PageHeader, Panel, Pill, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { formatDate, formatMoney } from "@/lib/format";
import { billingSchema, invoicesSchema } from "@/lib/schemas";
import { t } from "@/lib/t";

export const metadata = { title: "Facturas" };

/** Facturas (D7, F3): invoices and credit notes of the account, PDF downloads, "Ver y pagar", payment method. */
export default async function InvoicesPage() {
  const [invoices, billing] = await Promise.all([load("facturacion", "/portal/invoices", invoicesSchema), load("facturacion", "/portal/billing", billingSchema)]);
  return (
    <>
      <PageHeader title={t("invoices.title")} subtitle={billing.ok ? t("invoices.balanceDue", { amount: formatMoney(billing.data.balanceDue) }) : undefined} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {!invoices.ok ? (
            <Unavailable />
          ) : invoices.data.invoices.length === 0 ? (
            <Empty text={t("invoices.empty")} testId="invoices-empty" />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="data" data-testid="invoices-table">
                <thead>
                  <tr>
                    <th>{t("invoices.col.invoice")}</th>
                    <th>{t("invoices.col.date")}</th>
                    <th>{t("invoices.col.due")}</th>
                    <th>{t("invoices.col.total")}</th>
                    <th>{t("invoices.col.balance")}</th>
                    <th>{t("invoices.col.status")}</th>
                    <th>{t("invoices.col.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.data.invoices.map((inv) => (
                    <tr key={inv.id} data-testid="invoice-row" data-number={inv.number}>
                      <td className="whitespace-nowrap">
                        <p className="font-semibold">{inv.number}</p>
                        {inv.fiscalNumber ? <p className="text-xs text-muted">{t("invoices.fiscal", { fiscalNumber: inv.fiscalNumber })}</p> : null}
                        {inv.testDocument ? <p className="text-xs font-semibold text-amber-700">{t("invoices.testDoc")}</p> : null}
                      </td>
                      <td className="whitespace-nowrap">{formatDate(inv.issuedAt)}</td>
                      <td className="whitespace-nowrap">{formatDate(inv.dueDate)}</td>
                      <td className="whitespace-nowrap">{formatMoney(inv.total)}</td>
                      <td className="whitespace-nowrap" data-testid="invoice-balance">
                        {formatMoney(inv.balance)}
                      </td>
                      <td>
                        <Pill value={inv.status} label={t(`invoices.status.${inv.status}`)} />
                      </td>
                      <td>
                        <div className="flex flex-col gap-1">
                          {inv.payUrl ? (
                            <a href={inv.payUrl} className={buttonClasses("primary", "sm")} data-testid="invoice-pay">
                              {t("invoices.pay")}
                            </a>
                          ) : null}
                          <a href={`/api/facturas/${inv.id}/pdf`} className="text-sm font-semibold text-brand hover:underline" data-testid="invoice-pdf">
                            {t("invoices.pdf")}
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Panel title={t("invoices.notes")}>
            {!invoices.ok ? (
              <Unavailable />
            ) : invoices.data.creditNotes.length === 0 ? (
              <p className="text-sm text-muted">{t("invoices.notesEmpty")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="data" data-testid="notes-table">
                  <thead>
                    <tr>
                      <th>{t("invoices.noteCol.note")}</th>
                      <th>{t("invoices.noteCol.invoice")}</th>
                      <th>{t("invoices.noteCol.date")}</th>
                      <th>{t("invoices.noteCol.total")}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.data.creditNotes.map((n) => (
                      <tr key={n.id}>
                        <td className="whitespace-nowrap">
                          <p className="font-semibold">{n.number}</p>
                          {n.fiscalNumber ? <p className="text-xs text-muted">{t("invoices.fiscal", { fiscalNumber: n.fiscalNumber })}</p> : null}
                        </td>
                        <td>{n.invoiceNumber ?? "—"}</td>
                        <td className="whitespace-nowrap">{formatDate(n.issuedAt)}</td>
                        <td className="whitespace-nowrap">{formatMoney(n.total)}</td>
                        <td>
                          <a href={`/api/notas-credito/${n.id}/pdf`} className="text-sm font-semibold text-brand hover:underline">
                            {t("invoices.pdf")}
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
        <Panel title={t("invoices.autopayTitle")} testId="autopay">
          {!billing.ok ? (
            <Unavailable />
          ) : (
            <div className="space-y-4 text-sm">
              <p data-testid="autopay-text">
                {billing.data.method && billing.data.autopay
                  ? t("invoices.autopayOn", { method: billing.data.method.label })
                  : billing.data.method
                    ? t("invoices.methodOnly", { method: billing.data.method.label })
                    : t("invoices.autopayOff")}
              </p>
              <PaymentSetupButton />
              <p className="text-muted">{t("invoices.yappy")}</p>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
