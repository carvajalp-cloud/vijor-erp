import { periodSchema } from "@vijor/events";
import { z } from "zod";

/** CONTRACT §4.4 DTOs (verbatim), plus `orEmpty` for action POSTs whose body may be absent. */
const uuid = z.string().uuid();
const flag = z.enum(["true", "false"]).transform((v) => v === "true");
export const HOST_PORT = /^[A-Za-z0-9.-]+:\d{1,5}$/;
const target = z.string().trim().min(3).max(500);
export const devAgentsBody = z
  .object({
    accountId: uuid,
    agents: z
      .array(
        z
          .object({
            /** default `sim-<accountId>-<slug(hostname)>` (domain `simAgentId`): re-posting a hostname updates the same agent */
            rmmAgentId: z.string().min(3).max(80).optional(),
            hostname: z.string().trim().min(1).max(63),
            os: z.string().trim().max(200).optional(),
            monitoringType: z.enum(["server", "workstation"]).default("workstation"),
            serial: z.string().trim().max(120).optional(),
            countedForBilling: z.boolean().optional(),
            /** default now */
            lastSeenAt: z.coerce.date().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
export const devAlertBody = z
  .object({
    agentId: uuid.optional(),
    rmmAgentId: z.string().min(3).max(120).optional(),
    severity: z.enum(["critical", "warning", "info"]),
    kind: z.enum(["availability", "check", "task", "custom"]).default("check"),
    message: z.string().trim().min(3).max(2000),
  })
  .strict()
  .refine((b) => b.agentId !== undefined || b.rmmAgentId !== undefined, {
    message: "agentId o rmmAgentId",
    path: ["agentId"],
  });
export const devBackupBody = z
  .object({
    agentId: uuid,
    ok: z.boolean(),
    lastOkAt: z.coerce.date().nullable().optional(),
    detail: z.string().trim().max(2000).optional(),
  })
  .strict();
/** A1: `at` backdates the synthetic outcomes (a demo or a test can stage a long outage); default now. */
export const devForceLinkBody = z
  .object({ status: z.enum(["down", "up"]), at: z.coerce.date().optional() })
  .strict();
export const linkMonitorBody = z
  .object({
    accountId: uuid,
    siteId: uuid,
    target,
    method: z.enum(["http", "tcp"]).default("http"),
    intervalSec: z.number().int().min(30).max(3600).default(60),
    failureThreshold: z.number().int().min(1).max(10).default(3),
    recoveryThreshold: z.number().int().min(1).max(10).default(2),
    carrierName: z.string().trim().min(1).max(120).optional(),
    carrierEmail: z.string().trim().email().optional(),
    carrierPhone: z.string().trim().min(6).max(30).optional(),
    circuitId: z.string().trim().min(1).max(80).optional(),
    /** A1 (G13): the customer's account or service number with the carrier. */
    carrierAccountRef: z.string().trim().min(1).max(120).optional(),
  })
  .strict(); // the service validates (method, target): http → http(s):// URL, tcp → host:port (HOST_PORT) → else 400 invalid_target
export const linkMonitorPatch = z
  .object({
    target: target.optional(),
    method: z.enum(["http", "tcp"]).optional(),
    intervalSec: z.number().int().min(30).max(3600).optional(),
    failureThreshold: z.number().int().min(1).max(10).optional(),
    recoveryThreshold: z.number().int().min(1).max(10).optional(),
    carrierName: z.string().trim().min(1).max(120).nullable().optional(),
    carrierEmail: z.string().trim().email().nullable().optional(),
    carrierPhone: z.string().trim().min(6).max(30).nullable().optional(),
    circuitId: z.string().trim().min(1).max(80).nullable().optional(),
    carrierAccountRef: z.string().trim().min(1).max(120).nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "nada que cambiar" });
/** A1 (D30): staff type the carrier's claim number from its reply; `null` clears it. */
export const linkIncidentPatch = z
  .object({ carrierClaimNumber: z.string().trim().min(1).max(80).nullable() })
  .strict();
export const probeBody = z.object({ monitorId: uuid.optional() }).strict();
/** Phase 5 (§19 B8): optional `accountIds` narrows the run; without it every account with agents is counted (unchanged). */
export const deviceCountBody = z
  .object({ period: periodSchema.optional(), accountIds: z.array(uuid).min(1).max(500).optional() })
  .strict();
/** Phase 5 dev simulator of a remote session (CONTRACT §5.4); same `RemoteAccessService.ingest` as the real audit pull. */
export const devSessionBody = z
  .object({
    rmmAgentId: z.string().trim().min(1).max(120),
    technicianId: z.string().trim().min(1).max(120),
    technicianName: z.string().trim().min(1).max(120).optional(),
    action: z.enum(["sesion_remota", "comando", "script"]).default("sesion_remota"),
    /** default now */
    at: z.string().datetime({ offset: true }).optional(),
    /** default `sim-<uuidv7>`; re-posting the same id ingests nothing */
    rmmSessionId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export const remoteAccessQuery = z
  .object({ limit: z.coerce.number().int().min(1).max(200).default(50) })
  .strict();
export const rmmMappingBody = z.object({ rmmClientId: z.string().trim().min(1).max(40).nullable() }).strict();
export const agentPatchBody = z
  .object({
    countedForBilling: z.boolean().optional(),
    accountId: uuid.nullable().optional(),
    retired: z.boolean().optional(),
  })
  .strict();
export const listQuery = z
  .object({
    accountId: uuid.optional(),
    open: flag.optional(),
    severity: z.enum(["critical", "warning", "info"]).optional(),
    rmmAlertId: z.string().max(120).optional(),
    ticketId: uuid.optional(),
    agentId: uuid.optional(),
    monitorId: uuid.optional(),
    id: uuid.optional(),
    period: periodSchema.optional(),
    unmapped: flag.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .strict();
export const devOutboxQuery = z
  .object({
    subject: z.string().min(3).max(120).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/** Path params: mutable resources are `:id` uuids (C9); RMM alert ids are opaque strings. */
export const idParam = uuid;
export const rmmAlertIdParam = z.string().trim().min(1).max(120);

/** An action POST may arrive without a body (Express 5 leaves `req.body` undefined): treat it as `{}`. */
export const orEmpty = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === undefined || v === null || v === "" ? {} : v), schema);

export type DevAgentsBody = z.infer<typeof devAgentsBody>;
export type DevAlertBody = z.infer<typeof devAlertBody>;
export type DevBackupBody = z.infer<typeof devBackupBody>;
export type LinkMonitorBody = z.infer<typeof linkMonitorBody>;
export type LinkMonitorPatch = z.infer<typeof linkMonitorPatch>;
export type LinkIncidentPatch = z.infer<typeof linkIncidentPatch>;
export type DevForceLinkBody = z.infer<typeof devForceLinkBody>;
export type AgentPatchBody = z.infer<typeof agentPatchBody>;
export type ListQuery = z.infer<typeof listQuery>;
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;
export type DeviceCountBody = z.infer<typeof deviceCountBody>;
export type DevSessionBody = z.infer<typeof devSessionBody>;
export type RemoteAccessQuery = z.infer<typeof remoteAccessQuery>;
