import { createHash } from "node:crypto";

/**
 * Monthly billable device count (N15, REQ-14). An agent counts when it is `countedForBilling` (default true for
 * workstations, false for servers), was first seen before `windowEnd`, was seen in the `activeDays` before
 * `windowEnd`, and was not retired by `windowEnd`. `windowEnd = min(now, periodEnd(period))` is computed by the
 * caller.
 */
export interface AgentForCount {
  agentId: string;
  rmmAgentId: string;
  hostname: string;
  /** `agents.created_at`: when monitoreo first saw the agent. */
  firstSeenAt: Date;
  lastSeenAt: Date | null;
  countedForBilling: boolean;
  retiredAt: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function byHostname(a: AgentForCount, b: AgentForCount): number {
  if (a.hostname !== b.hostname) return a.hostname < b.hostname ? -1 : 1;
  if (a.agentId === b.agentId) return 0;
  return a.agentId < b.agentId ? -1 : 1;
}

/**
 * Retirement is judged at `windowEnd` like the other conditions, so recounting a past month after an agent was
 * retired gives the same result as the original count (the payload hash does not change).
 */
export function countDevices(
  agents: readonly AgentForCount[],
  windowEnd: Date,
  activeDays: number,
): { count: number; agents: AgentForCount[] } {
  const end = windowEnd.getTime();
  const activeSince = end - activeDays * DAY_MS;
  const counted = agents
    .filter(
      (a) =>
        a.countedForBilling &&
        (a.retiredAt === null || a.retiredAt.getTime() > end) &&
        a.firstSeenAt.getTime() < end &&
        a.lastSeenAt !== null &&
        a.lastSeenAt.getTime() >= activeSince,
    )
    .sort(byHostname);
  return { count: counted.length, agents: counted };
}

/** sha256 of the count and the sorted agent ids: `device_counts.payload_hash`, an event only when it changes. */
export function payloadHash(count: number, agentIds: readonly string[]): string {
  return createHash("sha256")
    .update(`${count}|${[...agentIds].sort().join(",")}`)
    .digest("hex");
}
