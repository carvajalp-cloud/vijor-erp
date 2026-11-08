import type { Logger } from "@vijor/service-kit";

import { isUuid, mapSeverity, parsePyDate, pyBool, pyNull } from "../domain/rmm-webhook.js";

import { isTimeout, networkReason } from "./net-errors.js";
import {
  RmmApiError,
  type RemoteAccessAction,
  type RmmAgentInfo,
  type RmmAuditEntry,
  type RmmClient,
  type RmmOpenAlert,
} from "./rmm.client.js";

/**
 * Phase 5 audit pull (CONTRACT §5.4) — **verify in staging**: built from the Tactical RMM 1.6.1 sources
 * (`logs/views.py` `GetAuditLogs.patch`, `logs/models.py` `AuditActionType`), never exercised against a live TRMM.
 * Only these actions are customer-device accesses; sessions opened directly in MeshCentral are absent from the log.
 */
export const AUDIT_ACTIONS: Readonly<Record<string, RemoteAccessAction>> = {
  remote_session: "sesion_remota",
  execute_command: "comando",
  execute_script: "script",
};
export const AUDIT_PAGE_SIZE = 100;
/** Safety cap per pull (10 000 entries); the cursor resumes from the last ingested entry on the next run. */
export const AUDIT_MAX_PAGES = 100;
const DAY_MS = 86_400_000;

/** Maps one TRMM audit row; anything that is not a device access (or lacks ids) → null. */
export function mapAuditEntry(row: Record<string, unknown>): RmmAuditEntry | null {
  const action = AUDIT_ACTIONS[pyNull(row["action"]) ?? ""];
  if (!action) return null;
  const id = pyNull(row["id"]);
  const rmmAgentId = pyNull(row["agent_id"]);
  const technicianId = pyNull(row["username"]);
  const at = parsePyDate(row["entry_time"]);
  if (id === null || rmmAgentId === null || technicianId === null || at === null) return null;
  if (id.length > 120 || rmmAgentId.length > 120) return null;
  return { rmmSessionId: id, rmmAgentId, technicianId: technicianId.slice(0, 120), action, at };
}

/**
 * `RMM_MODE=real`: the Tactical RMM REST API (tactical-rmm-spec §1–§3). Classic API = bare JSON arrays, no
 * pagination; header `X-API-KEY`; trailing slash on every path; alert listing is `PATCH /alerts/` with a filter
 * body. The API-key user needs `can_list_agents`, `can_list_clients`, `can_list_sites`, `can_view_customfields`
 * and `can_list_alerts` (README).
 */

/** TRMM custom fields read by the adapter (Settings > Global Settings > Custom Fields; names are case-sensitive). */
export const RMM_CUSTOM_FIELDS = {
  account: "CuentaERP",
  backupOk: "BackupOk",
  backupLastOk: "BackupLastOk",
} as const;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface TacticalRmmOptions {
  /** The `api.` host (RMM_BASE_URL), e.g. https://api.rmm.example.com */
  baseUrl: string;
  /** RMM_API_KEY: sent as `X-API-KEY`, never logged. */
  apiKey: string;
  log: Logger;
  /** Per-request timeout, default 15 s. */
  timeoutMs?: number | undefined;
  /** Injected by tests. */
  fetch?: FetchLike | undefined;
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const records = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const NOT_FOUND = Symbol("not-found");
/** Bounds of `rmmInventoryItemSchema` (hostname/serial 120, os 200). */
const clip = (s: string | null, max: number): string | undefined =>
  s === null ? undefined : s.slice(0, max);

interface FieldIds {
  clientAccount: number | null;
  agentAccount: number | null;
  backupOk: number | null;
  backupLastOk: number | null;
}

function fieldId(defs: Rec[], name: string, model: "client" | "agent"): number | null {
  const def = defs.find((d) => d["name"] === name && (d["model"] === undefined || d["model"] === model));
  const id = def?.["id"];
  return typeof id === "number" ? id : null;
}

function customValue(row: Rec, field: number | null): unknown {
  if (field === null) return undefined;
  return records(row["custom_fields"]).find((c) => c["field"] === field)?.["value"];
}

function accountOf(v: unknown): string | undefined {
  const s = pyNull(v);
  return s !== null && isUuid(s) ? s.toLowerCase() : undefined;
}

const OK_WORDS = new Set(["true", "ok", "1", "yes", "si", "sí", "success", "passing"]);
const FAIL_WORDS = new Set(["false", "fail", "failed", "error", "0", "no", "failing"]);

/** `BackupOk` may be a checkbox (boolean) or a text field written by a collector task; anything else = unknown. */
export function backupOkValue(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v === 1 ? true : v === 0 ? false : null;
  const s = pyNull(v)?.toLowerCase();
  if (s === undefined) return null;
  if (OK_WORDS.has(s)) return true;
  if (FAIL_WORDS.has(s)) return false;
  return null;
}

/**
 * `RmmApiError.message` is what staff read: `/status.rmmSyncError` (after the ERP's "Falló la última sincronización
 * de equipos y alertas:") and the 502 detail of `POST /jobs/rmm-sync`, so it is Spanish of Panamá;
 * `where` = "GET /agents/".
 */
function httpErrorMessage(status: number, where: string): string {
  if (status === 401)
    return `Tactical RMM rechazó la clave de API (HTTP 401 en ${where}); revisa RMM_API_KEY`;
  if (status === 403) {
    return `Tactical RMM negó el permiso a la clave de API (HTTP 403 en ${where}); revisa los permisos de su usuario`;
  }
  return `Tactical RMM respondió con error HTTP ${status} (${where})`;
}

function networkErrorMessage(err: unknown, timeoutMs: number, where: string): string {
  if (isTimeout(err)) return `Tactical RMM no respondió en ${timeoutMs} ms (${where})`;
  return `Tactical RMM no está accesible (${where}): ${networkReason(err, timeoutMs)}`;
}

export class TacticalRmmClient implements RmmClient {
  readonly mode = "real" as const;
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly http: FetchLike;

  constructor(private readonly opts: TacticalRmmOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.http = opts.fetch ?? ((url, init) => fetch(url, init));
  }

  /** `GET /agents/?detail=true` mapped through `GET /clients/` (client pk, `CuentaERP`) and the agent custom fields. */
  async listAgents(): Promise<RmmAgentInfo[]> {
    const fields = await this.fieldIds();
    const clientByName = new Map<string, { id: string | undefined; accountId: string | undefined }>();
    for (const c of records(await this.request("GET", "/clients/"))) {
      const name = pyNull(c["name"]);
      if (name !== null) {
        clientByName.set(name, {
          id: pyNull(c["id"]) ?? undefined,
          accountId: accountOf(customValue(c, fields.clientAccount)),
        });
      }
    }
    const out: RmmAgentInfo[] = [];
    for (const a of records(await this.request("GET", "/agents/?detail=true"))) {
      const rmmAgentId = pyNull(a["agent_id"]);
      if (rmmAgentId === null || rmmAgentId.length > 120) continue;
      const clientName = pyNull(a["client_name"]);
      const client = clientName === null ? undefined : clientByName.get(clientName);
      const monitoringType = pyNull(a["monitoring_type"]);
      const backupOk = backupOkValue(customValue(a, fields.backupOk));
      out.push({
        rmmAgentId,
        hostname: clip(pyNull(a["hostname"]), 120) ?? rmmAgentId,
        // TRMM computes online | offline | overdue per request; overdue is offline for us.
        status: pyNull(a["status"]) === "online" ? "online" : "offline",
        os: clip(pyNull(a["operating_system"]), 200),
        siteName: clip(pyNull(a["site_name"]), 200),
        clientId: client?.id,
        accountId: accountOf(customValue(a, fields.agentAccount)) ?? client?.accountId,
        monitoringType:
          monitoringType === "server" || monitoringType === "workstation" ? monitoringType : undefined,
        serial: clip(pyNull(a["serial_number"]), 120),
        lastSeenAt: parsePyDate(a["last_seen"]) ?? undefined,
        backup:
          backupOk === null
            ? undefined
            : { ok: backupOk, lastOkAt: parsePyDate(customValue(a, fields.backupLastOk)) ?? undefined },
      });
    }
    return out;
  }

  /** Open alerts: `PATCH /alerts/ {"resolvedFilter": false, "snoozedFilter": false}` (TRMM returns hidden=false only). */
  async listOpenAlerts(): Promise<RmmOpenAlert[]> {
    const body = await this.request("PATCH", "/alerts/", { resolvedFilter: false, snoozedFilter: false });
    const rows = Array.isArray(body) ? records(body) : isRecord(body) ? records(body["alerts"]) : [];
    const out: RmmOpenAlert[] = [];
    for (const r of rows) {
      const id = pyNull(r["id"]);
      if (id === null || r["hidden"] === true || pyBool(r["resolved"]) === true) continue;
      out.push({
        id,
        rmmAgentId: pyNull(r["agent_id"]),
        severity: mapSeverity(pyNull(r["severity"])),
        type: pyNull(r["alert_type"]) ?? "custom",
        message: pyNull(r["message"]) ?? "",
        time: parsePyDate(r["alert_time"]),
      });
    }
    return out;
  }

  /** `GET /alerts/<id>/` works for any alert, hidden or not; 404 → null. */
  async getAlert(id: string): Promise<{ id: string; resolved: boolean; resolvedOn: Date | null } | null> {
    const body = await this.request("GET", `/alerts/${encodeURIComponent(id)}/`, undefined, true);
    if (body === NOT_FOUND || !isRecord(body)) return null;
    return {
      id: pyNull(body["id"]) ?? id,
      resolved: pyBool(body["resolved"]) === true,
      resolvedOn: parsePyDate(body["resolved_on"]),
    };
  }

  /**
   * Phase 5 (verify in staging): `PATCH /logs/audit/` with `{ pagination: { sortBy: "entry_time", descending: false,
   * page, rowsPerPage: 100 }, timeFilter }` (`timeFilter` = days back, TRMM filters `entry_time >= now - days`); the
   * answer is `{ audit_logs: [...], total }` (a bare array is accepted too). Entries before `since` are dropped here.
   * The API-key user needs `can_view_auditlogs`.
   */
  async listAuditLogs(q: { since: Date }, now = new Date()): Promise<RmmAuditEntry[]> {
    const timeFilter = Math.max(1, Math.ceil((now.getTime() - q.since.getTime()) / DAY_MS) + 1);
    const out: RmmAuditEntry[] = [];
    for (let page = 1; page <= AUDIT_MAX_PAGES; page++) {
      const body = await this.request("PATCH", "/logs/audit/", {
        pagination: { sortBy: "entry_time", descending: false, page, rowsPerPage: AUDIT_PAGE_SIZE },
        timeFilter,
      });
      const rows = Array.isArray(body) ? records(body) : isRecord(body) ? records(body["audit_logs"]) : [];
      for (const r of rows) {
        const e = mapAuditEntry(r);
        if (e && e.at.getTime() >= q.since.getTime()) out.push(e);
      }
      const total = isRecord(body) && typeof body["total"] === "number" ? body["total"] : null;
      if (Array.isArray(body) || rows.length < AUDIT_PAGE_SIZE) break;
      if (total !== null && page * AUDIT_PAGE_SIZE >= total) break;
    }
    return out.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  /** Custom field pks, read once per sync (`listAgents` call). */
  private async fieldIds(): Promise<FieldIds> {
    const clientDefs = records(await this.request("GET", "/core/customfields/?model=client"));
    const agentDefs = records(await this.request("GET", "/core/customfields/?model=agent"));
    return {
      clientAccount: fieldId(clientDefs, RMM_CUSTOM_FIELDS.account, "client"),
      agentAccount: fieldId(agentDefs, RMM_CUSTOM_FIELDS.account, "agent"),
      backupOk: fieldId(agentDefs, RMM_CUSTOM_FIELDS.backupOk, "agent"),
      backupLastOk: fieldId(agentDefs, RMM_CUSTOM_FIELDS.backupLastOk, "agent"),
    };
  }

  private async request(
    method: "GET" | "PATCH",
    path: string,
    body?: unknown,
    allowNotFound = false,
  ): Promise<unknown> {
    const route = path.split("?")[0] ?? path;
    if (!route.endsWith("/")) throw new Error(`Tactical RMM paths need a trailing slash: ${route}`);
    const where = `${method} ${route}`;
    let res: Response;
    try {
      res = await this.http(`${this.base}${path}`, {
        method,
        headers: {
          "X-API-KEY": this.opts.apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new RmmApiError(0, route, networkErrorMessage(err, this.timeoutMs, where));
    }
    if (allowNotFound && res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return NOT_FOUND;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      const err = new RmmApiError(res.status, route, httpErrorMessage(res.status, where));
      if (err.auth) {
        this.opts.log.error(
          { status: res.status, path: route },
          "Tactical RMM rejected the API key: check RMM_API_KEY and the permissions of its user (README)",
        );
      }
      throw err;
    }
    try {
      const data: unknown = await res.json();
      return data;
    } catch {
      throw new RmmApiError(
        res.status,
        route,
        `Tactical RMM devolvió una respuesta que no es JSON (${where})`,
      );
    }
  }
}
