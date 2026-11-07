import { createHash } from "node:crypto";

/**
 * Agent inventory of one account (F8.3, REQ-12). `inventario.actualizado` leaves only when the account's
 * snapshot hash changes; the hash covers identity fields only (id, hostname, os, serial, type, retired), never
 * `last_seen_at` or online/offline, so re-posting or re-syncing the same agents stays silent.
 */
export interface InventoryFacts {
  rmmAgentId: string;
  hostname: string;
  os: string | null;
  serial: string | null;
  monitoringType: "server" | "workstation" | null;
  retired: boolean;
}

/** sha256 of the account's agents sorted by RMM id (`account_rm.inventory_hash`). */
export function inventoryHash(items: readonly InventoryFacts[]): string {
  const rows = [...items]
    .sort((a, b) => (a.rmmAgentId < b.rmmAgentId ? -1 : a.rmmAgentId > b.rmmAgentId ? 1 : 0))
    .map((i) => [i.rmmAgentId, i.hostname, i.os ?? "", i.serial ?? "", i.monitoringType ?? "", i.retired]);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

/** Equipment type for mesa (`equipmentTypeSchema`): servers are "servidor", workstations "computadora". */
export function equipmentType(t: "server" | "workstation" | null): "servidor" | "computadora" | undefined {
  if (t === "server") return "servidor";
  if (t === "workstation") return "computadora";
  return undefined;
}

/** Lowercase ASCII slug: letters and digits, runs of anything else become one "-". */
export function slug(s: string): string {
  const out = s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return out === "" ? "agente" : out;
}

/**
 * Default RMM id of a simulator agent (CONTRACT §4.4 `devAgentsBody`): `sim-<accountId>-<slug>`, so re-posting a
 * hostname updates the same agent. Deviation from the §4.4 comment ("first 8 of accountId"): clientes ids are uuidv7,
 * whose first 8 hex digits are the creation time in ~65 s steps, so two accounts created in the same minute got the
 * same ids and the second one's simulator post took over the first one's agents. The whole uuid (36 characters) keeps
 * the id unique per account and within the 120 characters of an RMM id (hostname ≤ 63).
 */
export function simAgentId(accountId: string, hostname: string): string {
  return `sim-${accountId.toLowerCase()}-${slug(hostname)}`.slice(0, 120);
}
