import type { BaseEnv, Database, Logger } from "@vijor/service-kit";

import { validateGraphEnv, type GraphEnv } from "./env.js";
import { RealGraphDirectory } from "./real.graph.js";
import type { m365SimDirectory } from "./sim-directory.schema.js";
import { SimulatedGraphDirectory } from "./simulated.graph.js";
import { GraphUnavailableError, type GraphDirectory, type GraphSku, type GraphUser } from "./types.js";

export * from "./types.js";
export * from "./env.js";
export { generateM365Password, M365_PASSWORD_LENGTH } from "./password.js";
export { m365SimDirectory, type SimDirectoryRow } from "./sim-directory.schema.js";
export { RealGraphDirectory } from "./real.graph.js";
export { SimulatedGraphDirectory, simBehaviour, simulatedSkuId, SIM_SKU_PART_NUMBER, type SimBehaviour, type SimSeedUser } from "./simulated.graph.js";

/** What clientes `/status.graphMode` answers (§5.1, §19 minor 13). */
export type GraphStatusMode = "real" | "simulated" | "no_disponible";

const unavailable = <T>(): Promise<T> => Promise.reject(new GraphUnavailableError());

/**
 * `GRAPH_MODE=simulated` outside dev/test (D9): reports `mode "simulated"` but every call rejects with
 * `GraphUnavailableError`, so clientes answers 503 `m365_no_disponible` and never tells a customer a user exists.
 */
export class UnavailableGraphDirectory implements GraphDirectory {
  readonly mode = "simulated" as const;
  listSubscribedSkus(): Promise<GraphSku[]> {
    return unavailable();
  }
  listUsers(): Promise<GraphUser[]> {
    return unavailable();
  }
  findUser(): Promise<GraphUser | null> {
    return unavailable();
  }
  createUser(): Promise<GraphUser> {
    return unavailable();
  }
  assignLicense(): Promise<void> {
    return unavailable();
  }
  disableUser(): Promise<void> {
    return unavailable();
  }
  revokeSessions(): Promise<void> {
    return unavailable();
  }
  directoryRoles(): Promise<string[]> {
    return unavailable();
  }
}

/** `real` / `simulated`, or `no_disponible` for the stub (simulated outside dev/test). */
export function graphStatusMode(graph: GraphDirectory): GraphStatusMode {
  return graph instanceof UnavailableGraphDirectory ? "no_disponible" : graph.mode;
}

/** Whether the directory can be used at all (false only for the stub). */
export function graphAvailable(graph: GraphDirectory): boolean {
  return !(graph instanceof UnavailableGraphDirectory);
}

/**
 * Builds the directory of clientes (CONTRACT §6). Real mode validates the credentials (boot error without them).
 * Simulated mode only when `ENV_NAME` is dev|test; elsewhere the stub (warned once at build time).
 */
export function buildGraph(env: GraphEnv & Pick<BaseEnv, "ENV_NAME">, db: Database<{ m365SimDirectory: typeof m365SimDirectory }>, log: Logger): GraphDirectory {
  validateGraphEnv(env);
  if (env.GRAPH_MODE === "real") return new RealGraphDirectory(env, log);
  if (env.ENV_NAME === "dev" || env.ENV_NAME === "test") return new SimulatedGraphDirectory(db, env.M365_SIM_LICENCES, log);
  log.warn({ envName: env.ENV_NAME }, "GRAPH_MODE=simulated outside dev/test: Microsoft 365 is unavailable (writes answer 503)");
  return new UnavailableGraphDirectory();
}
