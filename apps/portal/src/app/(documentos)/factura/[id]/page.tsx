import { Container, Section } from "@vijor/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BillingAutoRefresh } from "@/documentos/components/billing-auto-refresh";
import { BillingInvoiceDetail } from "@/documentos/components/billing-invoice";
import { BillingPay } from "@/documentos/components/billing-pay";
import { PageIntro } from "@/documentos/components/page-intro";
import { dateLabel, displayStatus, facturacion, ID_RE, panamaDate, payGateways, positive, TOKEN_RE } from "@/documentos/lib/facturacion";
import { t } from "@/documentos/lib/t";

/** Tokenized customer page (F10.2): never indexed, never in the sitemap or linked from the site. */
export const metadata: Metadata = { title: t.billing.invoice.title.replace("{number}", "").trim(), robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string; estado?: string }> }) {
  const { id } = await params;
  const { token, estado } = await searchParams;
  if (!ID_RE.test(id) || !token || !TOKEN_RE.test(token)) notFound();
  const b = t.billing.invoice;
  const [result, status] = await Promise.all([facturacion.invoicePublic(id, token), facturacion.status()]);
  if (!result.ok) {
    return (
      <Container className="max-w-2xl py-24 text-center">
        <p className="text-muted" data-testid="invoice-not-found">
          {b.notFound}
        </p>
      </Container>
    );
  }
  const invoice = result.data;
  const shown = displayStatus(invoice);
  const payable = positive(invoice.balance) && (shown === "emitida" || shown === "vencida");
  const gateways = payGateways(status.ok ? status.data : null, invoice);
  const simulated = status.ok && status.data.paymentsMode === "simulated";
  // back from the provider's page (`volver`) or from a test payment (`pagado`): paid → thanks; not yet → wait and re-read
  // a rejected page payment after the return shows the retry (pay buttons + "no se aprobó") instead of waiting forever
  const rejectedOnReturn = estado === "volver" && invoice.payment.lastPageStatus === "rechazado" && !invoice.payment.pending;
  const returned = (estado === "volver" || estado === "pagado") && !rejectedOnReturn;

  return (
    <>
      <PageIntro title={b.title.replace("{number}", invoice.number)} text={invoice.company ?? undefined}>
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
          {invoice.issuedAt ? <span>{b.issued.replace("{date}", dateLabel(panamaDate(invoice.issuedAt)))}</span> : null}
          {invoice.dueDate ? <span data-testid="invoice-due">{b.due.replace("{date}", dateLabel(invoice.dueDate))}</span> : null}
          {shown ? (
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${shown === "vencida" ? "bg-red-100 text-red-800" : shown === "emitida" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-800"}`}
              data-testid="invoice-status"
              data-status={shown}
            >
              {b.status[shown]}
            </span>
          ) : null}
        </div>
      </PageIntro>
      <Section>
        <Container className="max-w-3xl">
          <BillingInvoiceDetail invoice={invoice} id={id} token={token} />
        </Container>
      </Section>
      {payable || (returned && shown === "pagada") ? (
        <Section className="bg-slate-50" id="pagar">
          <Container className="max-w-3xl">
            {returned && !payable ? (
              <p className="text-lg font-semibold text-ink" role="status" data-testid="invoice-paid">
                {b.paid}
              </p>
            ) : returned ? (
              <>
                <p className="text-lg text-ink" role="status" data-testid="invoice-pending">
                  {b.pending}
                </p>
                <BillingAutoRefresh />
              </>
            ) : gateways.length > 0 ? (
              <>
                {rejectedOnReturn ? (
                  <p className="mb-4 text-sm text-red-600" role="alert" data-testid="invoice-rejected-return">
                    {b.rejected}
                  </p>
                ) : null}
                <BillingPay id={id} token={token} gateways={gateways} simulated={simulated} />
              </>
            ) : null}
          </Container>
        </Section>
      ) : null}
    </>
  );
}
