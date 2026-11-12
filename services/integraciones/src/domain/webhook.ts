import { periodSchema } from "@vijor/events";
import { z } from "zod";

import { periodOk } from "./usage.js";

/**
 * CONTRACT §3.2 / §6.2: the NetOps webhook body `{ type, version: 1, occurredAt, data }` and the eight v1 `data`
 * shapes. These are NetOps payloads (external): they never leave integraciones (D4); the ERP events are in
 * `@vijor/events` (`integraciones.ts`).
 */
const uuid = z.string().uuid();
const iso = z.string().datetime({ offset: true });
const netopsId = z.string().trim().min(1).max(120);
const severity = z.enum(["critical", "high", "warning", "info"]);
const link = z.object({ label: z.string().trim().min(1).max(80), url: z.string().url().max(2000) });

export const ticketRequestedData = z.object({
  id: netopsId,
  customerExternalId: uuid,
  siteExternalId: uuid.optional(),
  kind: z.string().trim().min(1).max(60),
  severity,
  title: z.string().trim().min(1).max(200),
  detail: z.string().max(4000).optional(),
  startedAt: iso,
  links: z.array(link).max(10).optional(),
});
export const ticketUpdatedData = z.object({
  id: netopsId,
  at: iso,
  note: z.string().trim().min(1).max(2000),
  status: z.enum(["open", "acknowledged", "resolved"]).optional(),
});
export const incidentResolvedData = z.object({
  id: netopsId,
  resolvedAt: iso,
  durationMin: z.number().int().nonnegative(),
  cause: z.string().max(2000).optional(),
  rfoUrl: z.string().url().max(2000).optional(),
});
const count = z.number().int().nonnegative();
export const usageMonthlyData = z.object({
  customerExternalId: uuid,
  period: periodSchema,
  devicesCounted: count,
  usersCounted: count,
  servers: count,
  detailUrl: z.string().url().max(2000).optional(),
});
export const accessRecordedData = z.object({
  id: netopsId.optional(),
  customerExternalId: uuid,
  at: iso,
  technician: z.string().trim().min(1).max(120),
  technicianName: z.string().trim().min(1).max(120).optional(),
  device: z.string().trim().min(1).max(120),
  action: z.string().trim().min(1).max(60),
});
export const carrierClaimUpdatedData = z.object({
  customerExternalId: uuid,
  siteExternalId: uuid,
  claimNumber: z.string().trim().min(1).max(80),
  creditRequested: z.boolean(),
  ticketId: netopsId.optional(),
});
export const controlsReportData = z.object({
  sources: z.array(z.object({ kind: z.string().trim().min(1).max(40), mode: z.enum(["real", "simulated"]) })).max(50),
  unmonitoredSites: z.array(uuid).max(5000),
  controls: z
    .array(z.object({ key: z.string().trim().min(1).max(60), active: z.boolean(), real: z.boolean(), since: iso.optional() }))
    .max(100)
    .optional(),
  reportedAt: iso.optional(),
});
export const reportPublishedData = z.object({
  customerExternalId: uuid,
  period: periodSchema,
  url: z.string().url().max(2000),
  publishedAt: iso,
});

export const NETOPS_DATA = {
  "ticket.requested": ticketRequestedData,
  "ticket.updated": ticketUpdatedData,
  "incident.resolved": incidentResolvedData,
  "usage.monthly": usageMonthlyData,
  "access.recorded": accessRecordedData,
  "carrier.claim.updated": carrierClaimUpdatedData,
  "monitoring.status": controlsReportData,
  "report.published": reportPublishedData,
} as const;

export type NetopsEventType = keyof typeof NETOPS_DATA;
export const NETOPS_EVENT_TYPES = Object.keys(NETOPS_DATA) as NetopsEventType[];
export type NetopsData<T extends NetopsEventType> = z.infer<(typeof NETOPS_DATA)[T]>;
export type NetopsEvent = { [T in NetopsEventType]: { type: T; occurredAt: string; data: NetopsData<T> } }[NetopsEventType];
export type ControlsReport = z.infer<typeof controlsReportData>;
export type NetopsSeverity = z.infer<typeof severity>;

export type ParsedDelivery =
  | { kind: "ok"; event: NetopsEvent }
  | { kind: "ignorado" }
  | { kind: "invalido"; issues: string[] };

const envelope = z.object({ type: z.string().min(1).max(80), version: z.unknown(), occurredAt: iso, data: z.unknown() });

function issuesOf(error: z.ZodError, prefix: string): string[] {
  return error.issues.map((i) => `${[prefix, ...i.path].filter((p) => p !== "").join(".")}: ${i.message}`);
}

export function isNetopsEventType(type: string): type is NetopsEventType {
  return Object.prototype.hasOwnProperty.call(NETOPS_DATA, type);
}

/**
 * Header type + raw JSON body → the typed event, `ignorado` (unknown type or `version ≠ 1`, answered 200) or
 * `invalido` (422: not an object, `type` ≠ header, `data` fails its schema, usage period out of range).
 */
export function parseDelivery(headerType: string | undefined, body: unknown, now: Date = new Date()): ParsedDelivery {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { kind: "invalido", issues: ["body: se esperaba un objeto JSON"] };
  const type = (body as { type?: unknown }).type;
  if (typeof type !== "string" || type.length === 0) return { kind: "invalido", issues: ["type: requerido"] };
  if (headerType !== undefined && headerType !== type) return { kind: "invalido", issues: ["type: no coincide con X-NetOps-Event"] };
  if (!isNetopsEventType(type) || (body as { version?: unknown }).version !== 1) return { kind: "ignorado" };
  const env = envelope.safeParse(body);
  if (!env.success) return { kind: "invalido", issues: issuesOf(env.error, "") };
  const data = NETOPS_DATA[type].safeParse(env.data.data);
  if (!data.success) return { kind: "invalido", issues: issuesOf(data.error, "data") };
  if ((type === "usage.monthly" || type === "report.published") && !periodOk((data.data as { period: string }).period, now)) {
    return { kind: "invalido", issues: ["data.period: periodo_fuera_de_rango"] };
  }
  return { kind: "ok", event: { type, occurredAt: env.data.occurredAt, data: data.data } as NetopsEvent };
}

export type NetopsTicketKind = "link_down" | "device_alert" | "backup_failed" | "config_backup_failed" | "security_alert" | "other";
export type RemoteAccessAction = "sesion_remota" | "comando" | "script" | "otro";

const KIND_MAP: Record<string, NetopsTicketKind> = {
  link_down: "link_down",
  "link.down": "link_down",
  enlace_caido: "link_down",
  device_alert: "device_alert",
  alert: "device_alert",
  backup_failed: "backup_failed",
  config_backup_failed: "config_backup_failed",
  security_alert: "security_alert",
  security: "security_alert",
};

/** NetOps kind vocabulary (§3.2, case-insensitive); null for a blank kind (the schema rejects it first). */
export function normalizeKind(raw: string): NetopsTicketKind | null {
  const k = raw.trim().toLowerCase();
  if (k === "") return null;
  return KIND_MAP[k] ?? "other";
}

const ACTION_MAP: Record<string, RemoteAccessAction> = {
  remote_session: "sesion_remota",
  sesion_remota: "sesion_remota",
  session: "sesion_remota",
  command: "comando",
  comando: "comando",
  script: "script",
};

export function normalizeAccessAction(raw: string): RemoteAccessAction {
  return ACTION_MAP[raw.trim().toLowerCase()] ?? "otro";
}
