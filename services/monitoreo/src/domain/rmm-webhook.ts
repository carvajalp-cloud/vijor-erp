/**
 * Inbound Tactical RMM webhook (tactical-rmm-spec §3.5, CONTRACT §6.7). We author the JSON body in the TRMM URL
 * Action, but TRMM fills the placeholders with Python `str()`: absent values arrive as "None", booleans as
 * "True"/"False", datetimes as "2026-11-06 18:21:07.123456+00:00", numeric ids as numbers. Pure parsing; the
 * controller checks the Bearer secret and the ingest service decides what to store and emit.
 */
export type RmmSeverity = "critical" | "warning" | "info";
export type RmmWebhookEvent = "alert.failure" | "alert.resolved";

export interface ParsedRmmWebhook {
  event: RmmWebhookEvent;
  alert: {
    id: string;
    type: string;
    severity: RmmSeverity;
    message: string;
    time: Date | null;
    resolvedOn: Date | null;
  };
  agent: {
    agentId: string | null;
    hostname: string | null;
    plat: string | null;
    monitoringType: "server" | "workstation" | null;
    lastSeen: Date | null;
  };
  client: { id: string | null; name: string | null; accountId: string | null };
  site: { id: string | null; name: string | null };
  check: { type: string | null; desc: string | null };
}

/** Bounds of the monitoreo events (`rmmId` max 120, `hostname` max 120, `message` max 2000, `kind` max 60). */
const MAX_ID = 120;
const MAX_HOSTNAME = 120;
const MAX_MESSAGE = 2000;
const MAX_KIND = 60;
/** Shown in the ERP and in the ticket subject when TRMM sends an empty message. */
const NO_MESSAGE = "Alerta sin descripción";

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const asRecord = (v: unknown): Rec => (isRecord(v) ? v : {});
const isEvent = (s: string): s is RmmWebhookEvent => s === "alert.failure" || s === "alert.resolved";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for any RFC 4122-shaped uuid (the `CuentaERP` custom field must hold the ERP account uuid). */
export function isUuid(v: string): boolean {
  return UUID.test(v);
}

/** "None" | "" | null | undefined → null; strings are trimmed; finite numbers → String; anything else → null. */
export function pyNull(v: unknown): string | null {
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s === "" || s === "None" ? null : s;
}

/** "True"/"False" (any case) and real booleans; anything else → null. */
export function pyBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (s === "true") return true;
  if (s === "false") return false;
  return null;
}

const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

function offsetMinutes(tz: string | undefined): number {
  if (tz === undefined || tz.toUpperCase() === "Z") return 0;
  const sign = tz.startsWith("-") ? -1 : 1;
  const digits = tz.slice(1).replace(":", "");
  return sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || "0"));
}

/**
 * ISO-8601 ("2026-11-06T18:21:07.123456Z") or Python `str(datetime)` ("2026-11-06 18:21:07.123456+00:00");
 * no offset = UTC (TRMM stores UTC). Parsed by hand so that microseconds, the space separator and impossible
 * dates (31 Feb) never depend on the JS engine's lenient fallback parser.
 */
export function parsePyDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== "string") return null;
  const m = DATE_TIME.exec(v.trim());
  if (!m) return null;
  const [year, month, day, hour, minute] = [m[1], m[2], m[3], m[4], m[5]].map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const second = Number(m[6] ?? "0");
  const ms = Number((m[7] ?? "0").slice(0, 3).padEnd(3, "0"));
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (new Date(utc).getUTCDate() !== day) return null;
  return new Date(utc - offsetMinutes(m[8]) * 60_000);
}

/** TRMM severities are info | warning | error; `error` (and "critical") → critical, which may open a ticket (N14). */
export function mapSeverity(s: string | null): RmmSeverity {
  const v = s?.trim().toLowerCase();
  if (v === "error" || v === "critical") return "critical";
  if (v === "warning") return "warning";
  return "info";
}

const clip = (s: string | null, max: number): string | null => (s === null ? null : s.slice(0, max));

export function parseRmmWebhook(
  body: unknown,
): { ok: true; value: ParsedRmmWebhook } | { ok: false; error: string } {
  if (!isRecord(body)) return { ok: false, error: "not_object" };
  const event = pyNull(body["event"]);
  if (event === null) return { ok: false, error: "missing_event" };
  if (!isEvent(event)) return { ok: false, error: "unknown_event" };
  const alert = body["alert"];
  if (!isRecord(alert)) return { ok: false, error: "missing_alert" };
  const id = pyNull(alert["id"]);
  if (id === null) return { ok: false, error: "missing_alert_id" };
  if (id.length > MAX_ID) return { ok: false, error: "invalid_alert_id" };

  const agent = asRecord(body["agent"]);
  const client = asRecord(body["client"]);
  const site = asRecord(body["site"]);
  const check = asRecord(body["check"]);
  const monitoringType = pyNull(agent["monitoring_type"]);
  const accountId = pyNull(client["account_id"]);
  const message = (pyNull(alert["message"]) ?? NO_MESSAGE).slice(0, MAX_MESSAGE);

  return {
    ok: true,
    value: {
      event,
      alert: {
        id,
        type: pyNull(alert["type"]) ?? "custom",
        severity: mapSeverity(pyNull(alert["severity"])),
        message,
        time: parsePyDate(alert["time"]),
        resolvedOn: parsePyDate(alert["resolved_on"]),
      },
      agent: {
        agentId: clip(pyNull(agent["agent_id"]), MAX_ID),
        hostname: clip(pyNull(agent["hostname"]), MAX_HOSTNAME),
        plat: pyNull(agent["plat"]),
        monitoringType:
          monitoringType === "server" || monitoringType === "workstation" ? monitoringType : null,
        lastSeen: parsePyDate(agent["last_seen"]),
      },
      client: {
        id: pyNull(client["id"]),
        name: pyNull(client["name"]),
        accountId: accountId !== null && isUuid(accountId) ? accountId.toLowerCase() : null,
      },
      site: { id: pyNull(site["id"]), name: pyNull(site["name"]) },
      check: { type: pyNull(check["type"]), desc: pyNull(check["desc"]) },
    },
  };
}

/**
 * `alerts.kind` / `AlertaCritica.kind`: the check type for check alerts ("ping", "diskspace", "script"), else the
 * TRMM alert type ("availability", "task", "custom").
 */
export function alertKind(p: Pick<ParsedRmmWebhook, "alert" | "check">): string {
  return (p.check.type ?? p.alert.type).slice(0, MAX_KIND);
}
