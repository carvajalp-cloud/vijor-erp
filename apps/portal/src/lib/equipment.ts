import type { EquipmentItem, Monitoring } from "./schemas";

/**
 * Portal "Equipos" (CONTRACT D8): mesa's inventory merged with monitoreo's live state by `assetId` = `rmmAgentId`,
 * falling back to the hostname (case-insensitive). Agents monitoreo knows that are not in the inventory yet (mesa's
 * sync lags) are appended so no monitored device is hidden. Pure.
 */
export type LiveState = "online" | "offline" | "none";

export interface EquipmentRow {
  key: string;
  hostname: string;
  typeLabel: string | null;
  os: string | null;
  siteName: string | null;
  state: LiveState;
  backup: { ok: boolean; lastOkAt: string | null } | null;
}

type Agent = Monitoring["agents"][number];

export function mergeEquipment(items: readonly EquipmentItem[], monitoring: Monitoring | null): EquipmentRow[] {
  const agents = monitoring?.agents ?? [];
  const byId = new Map(agents.map((a) => [a.rmmAgentId, a]));
  const byHost = new Map(agents.map((a) => [a.hostname.trim().toLowerCase(), a]));
  const used = new Set<string>();
  const rows: EquipmentRow[] = items.map((item) => {
    const agent: Agent | undefined = (item.assetId ? byId.get(item.assetId) : undefined) ?? byHost.get(item.hostname.trim().toLowerCase());
    if (agent) used.add(agent.rmmAgentId);
    return {
      key: item.id,
      hostname: item.hostname,
      typeLabel: item.typeLabel,
      os: item.os,
      siteName: item.siteName,
      state: agent ? (agent.online ? "online" : "offline") : "none",
      backup: agent?.backup ?? null,
    };
  });
  for (const agent of agents) {
    if (used.has(agent.rmmAgentId)) continue;
    rows.push({ key: `rmm:${agent.rmmAgentId}`, hostname: agent.hostname, typeLabel: null, os: null, siteName: null, state: agent.online ? "online" : "offline", backup: agent.backup });
  }
  return rows;
}
