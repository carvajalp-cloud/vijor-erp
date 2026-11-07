"use client";

import { type BadgeState, badgeState, unsentCount, useSync } from "@/lib/sync";
import { pendingLabel } from "@/lib/t";

const tones: Record<BadgeState, string> = {
  synced: "bg-green-100 text-green-800",
  pending: "bg-amber-100 text-amber-800",
  offline: "bg-slate-200 text-slate-800",
  login: "bg-red-100 text-red-800",
  error: "bg-red-100 text-red-800",
};

/**
 * Queue state in the shell header (CONTRACT §10.1/§10.4): `data-state` login > offline > error > pending > synced, and
 * the technician's unsent count ("Todo enviado", "1 cambio pendiente", "N cambios pendientes"). Opens /pendientes.
 */
export function SyncBadge() {
  const s = useSync();
  const state = badgeState(s);
  return (
    <a href="/pendientes" className="shrink-0">
      <span data-testid="sync-badge" data-state={state} role="status" aria-live="polite" className={`pill ${tones[state]}`}>
        {pendingLabel(unsentCount(s))}
      </span>
    </a>
  );
}
