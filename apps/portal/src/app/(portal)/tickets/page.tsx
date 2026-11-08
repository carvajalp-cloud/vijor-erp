import { buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { Empty, PageHeader, Pill, Unavailable } from "@/components/ui";
import { load } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { ticketListSchema } from "@/lib/schemas";
import { t } from "@/lib/t";

export const metadata = { title: "Tickets" };

const FILTERS = ["abiertos", "resueltos", "todos"] as const;
type Filter = (typeof FILTERS)[number];

export default async function TicketsPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const filter: Filter = (FILTERS as readonly string[]).includes(estado ?? "") ? (estado as Filter) : "abiertos";
  const tickets = await load("mesa", `/portal/tickets?estado=${filter}&limit=100`, ticketListSchema);
  return (
    <>
      <PageHeader
        title={t("tickets.title")}
        actions={
          <Link href="/tickets/nuevo" className={buttonClasses("primary", "sm")} data-testid="new-ticket">
            {t("tickets.new")}
          </Link>
        }
      />
      <nav className="mb-4 flex gap-2" aria-label={t("tickets.title")}>
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={`/tickets?estado=${f}`}
            aria-current={f === filter ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${f === filter ? "bg-brand text-white" : "bg-white text-ink ring-1 ring-line hover:bg-brand-soft"}`}
          >
            {t(`tickets.tabs.${f}`)}
          </Link>
        ))}
      </nav>
      {!tickets.ok ? (
        <Unavailable />
      ) : tickets.data.length === 0 ? (
        <Empty text={t("tickets.empty")} testId="tickets-empty" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="data" data-testid="tickets-table">
            <thead>
              <tr>
                <th>{t("tickets.col.number")}</th>
                <th>{t("tickets.col.subject")}</th>
                <th>{t("tickets.col.status")}</th>
                <th>{t("tickets.col.opened")}</th>
                <th>{t("tickets.col.activity")}</th>
              </tr>
            </thead>
            <tbody>
              {tickets.data.map((tk) => (
                <tr key={tk.id}>
                  <td className="whitespace-nowrap font-semibold">
                    <Link href={`/tickets/${tk.id}`} className="text-brand hover:underline">
                      {tk.number}
                    </Link>
                  </td>
                  <td>{tk.subject}</td>
                  <td>
                    <Pill value={tk.status} label={tk.statusLabel} />
                  </td>
                  <td className="whitespace-nowrap">{formatDate(tk.openedAt)}</td>
                  <td className="whitespace-nowrap">{formatDateTime(tk.lastActivityAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
