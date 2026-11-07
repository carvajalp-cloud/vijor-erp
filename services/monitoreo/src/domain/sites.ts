/**
 * Contracts and sites from the clientes read model (CONTRACT §0, N21, N36). monitoreo only learns contracts that
 * started (`clientes.contrato.activado`), so "active at t" is §0 without `start_at`.
 */
export type ContractStatus = "activo" | "por_vencer" | "renovado" | "cancelado";

export interface ContractFacts {
  kind: "soporte" | "internet";
  status: ContractStatus;
  /** Site names of an internet contract. */
  sites: readonly string[];
  effectiveEndAt: Date | null;
}

const OPEN: readonly ContractStatus[] = ["activo", "por_vencer", "renovado"];

/** CONTRACT §0: status activo | por_vencer | renovado and no effective end at or before `now`. */
export function isContractActive(c: ContractFacts, now: Date): boolean {
  if (!OPEN.includes(c.status)) return false;
  return c.effectiveEndAt === null || c.effectiveEndAt.getTime() > now.getTime();
}

const norm = (s: string): string => s.trim().toLowerCase();

/** N21: the site names of the account's active internet contracts, de-duplicated, in contract order. */
export function internetSites(contracts: readonly ContractFacts[], now: Date): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of contracts) {
    if (c.kind !== "internet" || !isContractActive(c, now)) continue;
    for (const site of c.sites) {
      const key = norm(site);
      if (key === "" || seen.has(key)) continue;
      seen.add(key);
      out.push(site);
    }
  }
  return out;
}

export interface MonitorFacts {
  siteId: string;
  siteName: string;
  active: boolean;
}

/**
 * N21: internet sites without an active link monitor. A contract names its sites; a monitor points at an account
 * site by id (and keeps its name), so a site counts as monitored when an active monitor has that site's id or name.
 */
export function unmonitoredSites(
  sites: readonly string[],
  accountSites: readonly { siteId: string; name: string }[],
  monitors: readonly MonitorFacts[],
): string[] {
  const active = monitors.filter((m) => m.active);
  return sites.filter((site) => {
    const key = norm(site);
    const ids = new Set(accountSites.filter((s) => norm(s.name) === key).map((s) => s.siteId));
    return !active.some((m) => ids.has(m.siteId) || norm(m.siteName) === key);
  });
}

/**
 * N36: the account had internet service and all of it ended (effective end passed, or cancelled without a known
 * end). An account without any internet contract in the read model is not "ended": its monitors keep probing.
 */
export function internetServiceEnded(contracts: readonly ContractFacts[], now: Date): boolean {
  const internet = contracts.filter((c) => c.kind === "internet");
  if (internet.length === 0) return false;
  return internet.every((c) =>
    c.effectiveEndAt !== null ? c.effectiveEndAt.getTime() <= now.getTime() : c.status === "cancelado",
  );
}
