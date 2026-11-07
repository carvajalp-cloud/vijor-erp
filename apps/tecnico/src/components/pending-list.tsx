"use client";

import { Button } from "@vijor/ui";
import { useState } from "react";

import { Empty, Loading, Notice, PageHeader, Pill } from "@/components/ui";
import { formatDateTime, formatTime } from "@/lib/format";
import type { QueueItem } from "@/lib/queue";
import { type SyncSnapshot, discard, findTicket, findVisit, foreignItems, ownItems, retry, syncNow, useSync } from "@/lib/sync";
import { errorText, fill, t } from "@/lib/t";

/** What a queued change is about, from the cached bootstrap (company, ticket number, equipment name). */
function describeTarget(s: SyncSnapshot, item: QueueItem): string | null {
  const [kind, id] = item.scope.split(":");
  if (!id) return null;
  if (kind === "visit") {
    const v = findVisit(s, id);
    return v ? `${v.account?.company ?? v.company ?? t.visit.noCompany} · ${v.address}` : null;
  }
  if (kind === "ticket") {
    const ticket = findTicket(s, id);
    return ticket ? `${ticket.number} · ${ticket.subject}` : null;
  }
  if (kind === "account") {
    const visit = s.data?.visits.find((v) => v.accountId === id);
    const host = item.body?.["hostname"];
    const parts = [visit?.account?.company ?? visit?.company, typeof host === "string" ? host : undefined].filter((p): p is string => !!p);
    return parts.length ? parts.join(" · ") : null;
  }
  if (kind === "equipment") {
    for (const v of s.data?.visits ?? []) {
      const row = v.equipment.find((e) => e.id === id);
      if (row) return row.hostname;
    }
  }
  return null;
}

function lastErrorText(item: QueueItem): string | null {
  if (!item.lastError) return null;
  if (item.state === "blocked" && item.lastError.code === "checkin_required") return t.sync.blocked;
  return errorText(item.lastError.code, item.lastError.detail);
}

function ItemRow({ s, item, foreign }: { s: SyncSnapshot; item: QueueItem; foreign: boolean }) {
  const target = describeTarget(s, item);
  const error = lastErrorText(item);
  const discardItem = () => {
    if (window.confirm(t.pending.discardConfirm)) void discard(item.id);
  };
  return (
    <li data-testid={"pending-" + item.id} className="rounded-xl border border-line bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold text-ink">{t.pending.ops[item.op]}</p>
        <Pill value={foreign ? "foreign" : item.state} label={foreign ? t.pending.foreign : t.pending.state[item.state]} />
      </div>
      {target ? <p className="mt-1 text-sm text-muted">{target}</p> : null}
      <p className="mt-1 text-xs text-muted">
        {fill(t.pending.createdAt, { when: formatDateTime(item.createdAt) })} · {fill(t.pending.attempts, { n: item.attempts })}
      </p>
      {item.state === "pending" && item.nextAttemptAt ? (
        <p className="text-xs text-muted">{fill(t.pending.nextAttempt, { when: formatTime(item.nextAttemptAt) })}</p>
      ) : null}
      {error ? (
        <div className="mt-2 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t.pending.lastError}</p>
          <p className={item.state === "failed" ? "text-red-700" : "text-ink"}>{error}</p>
        </div>
      ) : null}
      <div className="mt-3 flex gap-2">
        {!foreign ? (
          <Button size="sm" variant="secondary" onClick={() => void retry(item.id)}>
            {t.sync.retry}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={discardItem}>
          {t.sync.discard}
        </Button>
      </div>
    </li>
  );
}

/**
 * `/pendientes` (CONTRACT §10.1): every queued change with its state and last error in Spanish; "Reintentar" and
 * "Descartar" (with a confirm). Changes another technician left on this device are shown "de otro usuario", discard only.
 */
export function PendingList() {
  const s = useSync();
  const [busy, setBusy] = useState(false);

  async function refresh(): Promise<void> {
    setBusy(true);
    try {
      await syncNow();
    } finally {
      setBusy(false);
    }
  }

  if (!s.ready) return <Loading />;
  const own = ownItems(s);
  const foreign = foreignItems(s);
  return (
    <div className="space-y-4">
      <PageHeader
        title={t.pending.title}
        actions={
          <Button variant="secondary" size="sm" disabled={busy || !s.online} onClick={() => void refresh()}>
            {busy ? t.home.refreshing : t.home.refresh}
          </Button>
        }
      />
      {own.length === 0 && foreign.length === 0 ? <Empty text={t.pending.empty} /> : null}
      {own.length ? (
        <ul className="space-y-3">
          {own.map((item) => (
            <ItemRow key={item.id} s={s} item={item} foreign={false} />
          ))}
        </ul>
      ) : null}
      {foreign.length ? (
        <section className="space-y-3">
          <Notice>{t.pending.foreignNote}</Notice>
          <ul className="space-y-3">
            {foreign.map((item) => (
              <ItemRow key={item.id} s={s} item={item} foreign />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
