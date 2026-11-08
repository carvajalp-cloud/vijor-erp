import Link from "next/link";

import { PageHeader, Stat, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { formatDate, formatMoney, isPositive, sumMoney } from "@/lib/format";
import { billingSchema, equipmentListSchema, invoicesSchema, meSchema, reportListSchema, ticketListSchema } from "@/lib/schemas";
import { t } from "@/lib/t";

export const metadata = { title: "Inicio" };

/** Inicio (§12.1): greeting and four cards; each card fails on its own (a service down never hides the others). */
export default async function HomePage() {
  const [me, tickets, billing, invoices, equipment, reports] = await Promise.all([
    load("clientes", "/portal/me", meSchema),
    load("mesa", "/portal/tickets?estado=abiertos&limit=100", ticketListSchema),
    load("facturacion", "/portal/billing", billingSchema),
    load("facturacion", "/portal/invoices", invoicesSchema),
    load("mesa", "/portal/equipment", equipmentListSchema),
    load("reportes", "/portal/reports", reportListSchema),
  ]);
  // "Vencido: …" = the balances of overdue invoices as facturacion states them (display sum only, D28)
  const overdueAmount = invoices.ok ? sumMoney(invoices.data.invoices.filter((i) => i.status === "vencida").map((i) => i.balance.amount)) : null;
  const last = reports.ok ? reports.data[0] : undefined;
  return (
    <>
      <PageHeader title={me.ok ? t("home.greeting", { company: me.data.company }) : t("app.name")} />
      {billing.ok && billing.data.suspended ? (
        <p className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900" role="status">
          {t("home.suspended")}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tickets.ok ? (
          <Stat label={t("home.openTickets")} value={<span data-testid="open-tickets">{tickets.data.length}</span>}>
            <Link href="/tickets" className="font-semibold text-brand hover:underline">
              {t("home.seeTickets")}
            </Link>
          </Stat>
        ) : (
          <Unavailable />
        )}
        {billing.ok ? (
          <Stat
            label={t("home.balance")}
            value={<span data-testid="balance-due">{formatMoney(billing.data.balanceDue)}</span>}
            hint={
              <>
                {t("home.itbms")}
                {billing.data.overdue && overdueAmount && isPositive(overdueAmount) ? (
                  <span className="mt-1 block font-semibold text-red-700">{t("home.overdue", { amount: formatMoney(overdueAmount) })}</span>
                ) : null}
              </>
            }
          >
            <Link href="/facturas" className="font-semibold text-brand hover:underline">
              {t("home.seeInvoices")}
            </Link>
          </Stat>
        ) : (
          <Unavailable />
        )}
        {equipment.ok ? (
          <Stat label={t("home.equipment")} value={<span data-testid="equipment-count">{equipment.data.length}</span>}>
            <Link href="/equipos" className="font-semibold text-brand hover:underline">
              {t("home.seeEquipment")}
            </Link>
          </Stat>
        ) : (
          <Unavailable />
        )}
        {reports.ok ? (
          <Stat label={t("home.lastReport")} value={last ? <span className="text-lg capitalize">{last.periodLabel}</span> : <span className="text-sm font-normal text-muted">{t("home.noReport")}</span>} hint={last ? formatDate(last.generatedAt) : undefined}>
            {last ? (
              <a href={`/api/descargas/reportes/${last.id}`} className="font-semibold text-brand hover:underline" data-testid="last-report">
                {t("home.download")}
              </a>
            ) : null}
          </Stat>
        ) : (
          <Unavailable />
        )}
      </div>
    </>
  );
}
