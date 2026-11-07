import type { SlaDisplayState } from "./sla.js";
import { PRIORITY_RANK, type TicketPriority } from "./ticket.js";

/**
 * Order of the single queue (`GET /tickets`, CONTRACT §4.3): open tickets first, then the SLA
 * badge (incumplido, then en_riesgo, then the rest), then priority critica → baja, then the
 * oldest first. Pure; the service computes the SLA badge with `slaDisplay`.
 */
export interface QueueKey {
  open: boolean;
  slaState: SlaDisplayState;
  priority: TicketPriority;
  openedAt: Date;
}

/** 0 = incumplido, 1 = en_riesgo, 2 = anything else. */
export function slaUrgency(state: SlaDisplayState): number {
  if (state === "incumplido") return 0;
  return state === "en_riesgo" ? 1 : 2;
}

export function compareQueue(a: QueueKey, b: QueueKey): number {
  if (a.open !== b.open) return a.open ? -1 : 1;
  const urgency = slaUrgency(a.slaState) - slaUrgency(b.slaState);
  if (urgency !== 0) return urgency;
  const priority = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
  if (priority !== 0) return priority;
  return a.openedAt.getTime() - b.openedAt.getTime();
}
