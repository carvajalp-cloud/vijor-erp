import type { RmmAgentInfo, RmmClient, RmmOpenAlert } from "./rmm.client.js";

/**
 * `RMM_MODE=simulated` (the default): there is no RMM to pull from. Agents, alerts and backups come from the dev
 * simulator endpoints, which call the same application services as the webhook; `rmm-sync` therefore sees
 * nothing to reconcile.
 */
export class SimulatedRmmClient implements RmmClient {
  readonly mode = "simulated" as const;

  listAgents(): Promise<RmmAgentInfo[]> {
    return Promise.resolve([]);
  }

  listOpenAlerts(): Promise<RmmOpenAlert[]> {
    return Promise.resolve([]);
  }

  getAlert(_id: string): Promise<{ id: string; resolved: boolean; resolvedOn: Date | null } | null> {
    return Promise.resolve(null);
  }
}
