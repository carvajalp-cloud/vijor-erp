import Link from "next/link";
import { notFound } from "next/navigation";

import { ReplyForm } from "@/components/reply-form";
import { Banner, PageHeader, Panel, Pill, Unavailable } from "@/components/ui";
import { loadOrNotFound } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { isUuid, ticketDetailSchema } from "@/lib/schemas";
import { t, tOr } from "@/lib/t";

export const metadata = { title: "Ticket" };

const CLOSED = new Set(["resuelto", "cerrado"]);

/** Ticket detail (F2): customer timeline (messages and status changes only), visits, summary, reply while open. */
export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ creado?: string }> }) {
  const { id } = await params;
  const { creado } = await searchParams;
  if (!isUuid(id)) notFound();
  const res = await loadOrNotFound("mesa", `/portal/tickets/${id}`, ticketDetailSchema);
  if (!res.ok) return <Unavailable />;
  const tk = res.data;
  const closed = CLOSED.has(tk.status);
  return (
    <>
      <Link href="/tickets" className="text-sm font-semibold text-brand hover:underline">
        ← {t("tickets.back")}
      </Link>
      <div className="mt-3">
        <PageHeader title={`${tk.number} · ${tk.subject}`} subtitle={`${t("tickets.col.opened")}: ${formatDateTime(tk.openedAt)}${tk.site ? ` · ${t("tickets.site")}: ${tk.site.name}` : ""}`} actions={<Pill value={tk.status} label={tk.statusLabel} />} />
      </div>
      {creado ? (
        <div className="mb-4">
          <Banner tone="success" testId="ticket-created">
            {t("tickets.created", { number: tk.number })}
          </Banner>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {tk.description ? (
            <Panel title={t("tickets.description")}>
              <p className="whitespace-pre-wrap text-sm">{tk.description}</p>
            </Panel>
          ) : null}
          {tk.customerSummary ? (
            <Panel title={t("tickets.summary")} testId="ticket-summary">
              <p className="whitespace-pre-wrap text-sm">{tk.customerSummary}</p>
            </Panel>
          ) : null}
          <Panel title={t("tickets.timeline")} testId="ticket-timeline">
            {tk.events.length === 0 ? (
              <p className="text-sm text-muted">{t("tickets.noEvents")}</p>
            ) : (
              <ol className="space-y-3">
                {tk.events.map((ev) =>
                  ev.kind === "estado" ? (
                    <li key={ev.id} className="text-center text-xs text-muted" data-testid="event-estado">
                      {ev.body} · {formatDateTime(ev.at)}
                    </li>
                  ) : (
                    <li key={ev.id} className={`flex ${ev.direction === "in" ? "justify-end" : "justify-start"}`} data-testid={`event-${ev.direction ?? "x"}`}>
                      <div className={`max-w-[85%] rounded-xl px-4 py-2 text-sm ${ev.direction === "in" ? "bg-brand-soft" : "border border-line bg-white"}`}>
                        <p className="text-xs font-semibold text-muted">
                          {ev.direction === "in" ? (ev.authorName ?? t("tickets.you")) : (ev.authorName ?? t("tickets.team"))} · {formatDateTime(ev.at)}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap">{ev.body}</p>
                      </div>
                    </li>
                  ),
                )}
              </ol>
            )}
            <div className="mt-5 border-t border-line pt-4">
              {closed ? (
                <p className="text-sm text-muted" data-testid="ticket-closed-note">
                  {t("tickets.closedNote")}
                </p>
              ) : (
                <ReplyForm ticketId={tk.id} />
              )}
            </div>
          </Panel>
        </div>
        <div className="space-y-4">
          <Panel title={t("tickets.visits")}>
            {tk.visits.length === 0 ? (
              <p className="text-sm text-muted">—</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {tk.visits.map((v) => (
                  <li key={v.id}>
                    <p className="font-semibold">{tOr(`tickets.visitKind.${v.kind}`, v.kind)}</p>
                    <p className="text-muted">
                      {formatDate(v.scheduledAt)} · {tOr(`tickets.visitStatus.${v.status}`, v.status)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
