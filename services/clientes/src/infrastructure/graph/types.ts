/**
 * Microsoft Graph directory port of clientes (CONTRACT §6, D9–D11). Two adapters: `real.graph.ts` (app-only client
 * credentials, per customer tenant) and `simulated.graph.ts` (the `m365_sim_directory` table, dev/test only).
 * Outside dev/test a simulated configuration builds `UnavailableGraphDirectory`, whose calls throw `GraphUnavailableError`.
 */

export interface GraphUser {
  id: string;
  userPrincipalName: string;
  displayName: string;
  accountEnabled: boolean;
  skuIds: string[];
}

export interface GraphSku {
  skuId: string;
  skuPartNumber: string;
  total: number;
  consumed: number;
}

export interface NewGraphUser {
  displayName: string;
  givenName: string;
  surname: string;
  mailNickname: string;
  userPrincipalName: string;
  /** Temporary password: sent to Graph only, never logged, stored or put in an event (D11). */
  password: string;
}

/** A failure answered by (or on the way to) Graph. `status` 0 = no answer (timeout, network). Map with `graphErrorCode`. */
export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

/** Graph cannot be used in this environment (simulated mode outside dev/test). clientes answers 503 `m365_no_disponible`. */
export class GraphUnavailableError extends GraphError {
  constructor() {
    super(503, "serviceUnavailable", "Microsoft Graph is not available in this environment (GRAPH_MODE=simulated outside dev/test)");
    this.name = "GraphUnavailableError";
  }
}

export interface GraphDirectory {
  readonly mode: "real" | "simulated";
  listSubscribedSkus(tenantId: string): Promise<GraphSku[]>;
  listUsers(tenantId: string): Promise<GraphUser[]>;
  findUser(tenantId: string, upn: string): Promise<GraphUser | null>;
  createUser(tenantId: string, input: NewGraphUser): Promise<GraphUser>;
  assignLicense(tenantId: string, userId: string, add: string[], remove: string[]): Promise<void>;
  disableUser(tenantId: string, userId: string): Promise<void>;
  revokeSessions(tenantId: string, userId: string): Promise<void>;
  /** Directory roles the user holds (GET /users/{id}/transitiveMemberOf/microsoft.graph.directoryRole?$select=displayName); [] = none (§19 M8). */
  directoryRoles(tenantId: string, userId: string): Promise<string[]>;
}
