"use client";

import { Button } from "@vijor/ui";
import { useState } from "react";

import { Empty, ExtraQuoteBadge, Loading, Notice, PageHeader, Pill } from "@/components/ui";
import { formatDateTime, formatDay, formatTime, panamaDay } from "@/lib/format";
import type { QueueOp } from "@/lib/queue";
import { type BootstrapStatus, queuedOps, scopes, syncNow, useSync } from "@/lib/sync";
import { fill, t } from "@/lib/t";
import type { MeVisit } from "@/lib/types";

/** The marker of a visit with changes still in the queue (optimistic UI; the state itself comes from mesa). */
export function pendingVisitText(ops: readonly QueueOp[]): string | null {
  if (ops.includes("no_show")) return t.visit.pendingNoShow;
  if (ops.includes("checkout")) return t.visit.pendingCheckout;
  if (ops.includes("checkin")) return t.visit.pendingCheckin;
  return ops.length > 0 ? t.visit.pendingChanges : null;
}

function VisitCard({ visit, pending }: { visit: MeVisit; pending: string | null }) {
  return (
    <a
      href={"/visita?id=" + visit.id}
      data-testid={"visit-" + visit.id}
      className="block rounded-xl border border-line bg-white p-4 shadow-sm hover:border-brand"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-base font-bold text-ink">{formatTime(visit.scheduledAt)}</span>
        <Pill value={visit.status} label={t.visitStatus[visit.status]} />
      </div>
      <p className="mt-1 font-semibold text-ink">{visit.account?.company ?? visit.company ?? t.visit.noCompany}</p>
      <p className="text-sm text-muted">{visit.address}</p>
      <p className="mt-1 text-xs text-muted">
        {t.visitKind[visit.kind]}
        {visit.ticket ? ` · ${visit.ticket.number}` : ""}
      </p>
      {visit.billableExtra ? (
        <div className="mt-1">
          <ExtraQuoteBadge visit={visit} />
        </div>
      ) : null}
      {pending ? <p className="mt-1 text-xs font-semibold text-amber-700">{pending}</p> : null}
    </a>
  );
}

/** `/` (CONTRACT §10.1): "Hoy" and "Próximos días" from the IndexedDB cache, refreshed from /api/sync/bootstrap. */
export function TodayView() {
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

  const actions = (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void refresh()}>
      {busy ? t.home.refreshing : t.home.refresh}
    </Button>
  );
  if (!s.ready) return <Loading />;

  const visits = s.data?.visits ?? [];
  const today = panamaDay(new Date());
  const todays = visits.filter((v) => panamaDay(v.scheduledAt) <= today);
  const days = new Map<string, MeVisit[]>();
  for (const v of visits) {
    const day = panamaDay(v.scheduledAt);
    if (day > today) days.set(day, [...(days.get(day) ?? []), v]);
  }
  const card = (v: MeVisit) => (
    <li key={v.id}>
      <VisitCard visit={v} pending={pendingVisitText(queuedOps(s, scopes.visit(v.id)))} />
    </li>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.home.today}
        subtitle={s.data ? fill(t.home.lastSync, { when: formatDateTime(s.data.fetchedAt) }) : undefined}
        actions={actions}
      />
      {!s.online && s.data ? <Notice tone="warn">{t.home.offlineNote}</Notice> : null}
      {status === "error" ? <Notice tone="error">{t.home.refreshError}</Notice> : null}
      {!s.data ? (
        <Notice>{t.home.neverSynced}</Notice>
      ) : !s.data.me.technician ? (
        <Notice tone="warn">{t.errors.not_technician}</Notice>
      ) : (
        <>
          {todays.length ? <ul className="space-y-3">{todays.map(card)}</ul> : <Empty text={t.home.empty} />}
          <section className="space-y-3">
            <h2 className="text-lg font-extrabold text-ink">{t.home.upcoming}</h2>
            {days.size === 0 ? <Empty text={t.home.emptyUpcoming} /> : null}
            {[...days.entries()].map(([day, list]) => (
              <div key={day} className="space-y-2">
                <h3 className="text-sm font-semibold capitalize text-muted">{list[0] ? formatDay(list[0].scheduledAt) : day}</h3>
                <ul className="space-y-3">{list.map(card)}</ul>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
