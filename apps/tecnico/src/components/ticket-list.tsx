"use client";

import { Button } from "@vijor/ui";
import { useState } from "react";

import { Empty, Loading, Notice, PageHeader, Pill } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { type BootstrapStatus, queuedOps, scopes, syncNow, useSync } from "@/lib/sync";
import { fill, t } from "@/lib/t";
import type { SlaSummary, TicketListItem } from "@/lib/types";

/** SLA state and remaining business minutes, both computed by mesa (the PWA never does business-hours math). */
export function SlaLine({ sla }: { sla: SlaSummary }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Pill value={`sla_${sla.state}`} label={t.tickets.sla[sla.state]} />
      {sla.remainingBusinessMin !== null ? (
        <span className="text-xs text-muted">{fill(t.tickets.slaRemaining, { n: sla.remainingBusinessMin })}</span>
      ) : null}
    </span>
  );
}

function TicketCard({ ticket, pending }: { ticket: TicketListItem; pending: boolean }) {
  return (
    <a
      href={"/ticket?id=" + ticket.id}
      data-testid={"ticket-" + ticket.id}
      className="block rounded-xl border border-line bg-white p-4 shadow-sm hover:border-brand"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-bold text-brand-dark">{ticket.number}</span>
        <Pill value={ticket.priority} label={t.tickets.priority[ticket.priority]} />
      </div>
      <p className="mt-1 font-semibold text-ink">{ticket.subject}</p>
      <p className="text-sm text-muted">{ticket.company ?? t.tickets.noCompany}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Pill value={ticket.status} label={t.tickets.status[ticket.status]} />
        <SlaLine sla={ticket.sla} />
      </div>
      <p className="mt-1 text-xs text-muted">{fill(t.tickets.openedAt, { when: formatDateTime(ticket.openedAt) })}</p>
      {pending ? <p className="mt-1 text-xs font-semibold text-amber-700">{t.tickets.pendingChanges}</p> : null}
    </a>
  );
}

/** `/tickets` (CONTRACT §10.1): the technician's open tickets from the cached bootstrap. */
export function TicketList() {
  const s = useSync();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<BootstrapStatus | null>(null);

  async function refresh(): Promise<void> {
    setBusy(true);
    try {
      setStatus(await syncNow());
    } finally {
      setBusy(false);
    }
  }

  if (!s.ready) return <Loading />;
  const tickets = s.data?.tickets ?? [];
  return (
    <div className="space-y-4">
      <PageHeader
        title={t.tickets.title}
        actions={
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void refresh()}>
            {busy ? t.home.refreshing : t.home.refresh}
          </Button>
        }
      />
      {!s.online && s.data ? <Notice tone="warn">{t.home.offlineNote}</Notice> : null}
      {status === "error" ? <Notice tone="error">{t.home.refreshError}</Notice> : null}
      {!s.data ? (
        <Notice>{t.home.neverSynced}</Notice>
      ) : tickets.length === 0 ? (
        <Empty text={t.tickets.empty} />
      ) : (
        <ul className="space-y-3">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <TicketCard ticket={ticket} pending={queuedOps(s, scopes.ticket(ticket.id)).length > 0} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
