/**
 * The RMM port (WORKPACKAGES "RMM adapter"). `tactical-rmm.client.ts` is the only file that knows the Tactical
 * RMM API; `simulated-rmm.client.ts` answers empty lists (the dev simulator writes through the same application
 * services as the webhook). app.module.ts binds `RMM_CLIENT` by `RMM_MODE`.
 */
export const RMM_CLIENT = Symbol("monitoreo.rmmClient");

export interface RmmAgentInfo {
  rmmAgentId: string;
  hostname: string;
  status: "online" | "offline";
  os?: string | undefined;
  siteName?: string | undefined;
  /** TRMM client pk (as a string): matched against `account_rm.rmm_client_id`. */
  clientId?: string | undefined;
  /** ERP account uuid from the `CuentaERP` custom field (agent field first, then client field); never a non-uuid. */
  accountId?: string | undefined;
  monitoringType?: "server" | "workstation" | undefined;
  serial?: string | undefined;
  lastSeenAt?: Date | undefined;
  /** From the agent custom fields `BackupOk` / `BackupLastOk` (unverified convention, see README); absent = unknown. */
  backup?: { ok: boolean; lastOkAt?: Date | undefined; detail?: string | undefined } | undefined;
}

export interface RmmOpenAlert {
  id: string;
  rmmAgentId: string | null;
  severity: "critical" | "warning" | "info";
  type: string;
  message: string;
  time: Date | null;
}

/** What a technician did on a customer device (Phase 5 access log, `remote_access_log.action`). */
export type RemoteAccessAction = "sesion_remota" | "comando" | "script";

/**
 * One Tactical RMM audit entry about a device (Phase 5, CONTRACT §5.4): a remote session (MeshCentral through TRMM), a
 * command or a script run by a technician. Sessions opened directly in MeshCentral are not in the TRMM audit log.
 */
export interface RmmAuditEntry {
  /** The audit row id (as a string): idempotency key of the access log. */
  rmmSessionId: string;
  rmmAgentId: string;
  /** TRMM username of the technician. */
  technicianId: string;
  technicianName?: string | undefined;
  action: RemoteAccessAction;
  at: Date;
}

export interface RmmClient {
  readonly mode: "real" | "simulated";
  listAgents(): Promise<RmmAgentInfo[]>;
  listOpenAlerts(): Promise<RmmOpenAlert[]>;
  getAlert(id: string): Promise<{ id: string; resolved: boolean; resolvedOn: Date | null } | null>;
  /** Phase 5: device audit entries at or after `since`, oldest first (real mode; simulated answers `[]`). */
  listAuditLogs(q: { since: Date }): Promise<RmmAuditEntry[]>;
}

/**
 * A failed RMM API call. `status` 0 = network error or timeout; `auth` (401/403) means the API key or the role
 * permissions of its user are wrong (the caller shows it in `/status.rmmSyncError`). Never carries the key.
 */
export class RmmApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = "RmmApiError";
  }

  get auth(): boolean {
    return this.status === 401 || this.status === 403;
  }
}
