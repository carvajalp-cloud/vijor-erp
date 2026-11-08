import { z } from "zod";

import { customerDataAccessSchema, equipmentTypeSchema } from "./common.js";
import { defineEvent, periodSchema } from "./envelope.js";

const uuid = z.string().uuid();
const dt = z.string().datetime({ offset: true });
const rmmId = z.string().min(1).max(120);
const hostname = z.string().min(1).max(120);

export const linkMethodSchema = z.enum(["http", "tcp"]);
export const alertSeveritySchema = z.enum(["critical", "warning", "info"]);
export const carrierSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  email: z.string().email().optional(),
  phone: z.string().min(6).max(30).optional(),
  circuitId: z.string().min(1).max(80).optional(),
  // A1, optional: the customer's account or service number with the carrier (G13)
  accountRef: z.string().min(1).max(120).optional(),
});
export const rmmInventoryItemSchema = z.object({
  agentId: uuid,
  rmmAgentId: rmmId,
  hostname,
  os: z.string().min(1).max(200).optional(),
  type: equipmentTypeSchema.optional(),
  serial: z.string().min(1).max(120).optional(),
  status: z.enum(["online", "offline", "retirado"]),
  lastSeenAt: dt.optional(),
});
export const deviceCountAgentSchema = z.object({
  agentId: uuid,
  rmmAgentId: rmmId,
  hostname,
  lastSeenAt: dt.optional(),
  countedForBilling: z.boolean(),
});

export const AlertaCritica = defineEvent({
  type: "monitoreo.alerta.critica",
  version: 1,
  description: "A critical RMM alert of an active customer (webhook or simulator, idempotent by RMM alert id). mesa opens the ticket `ticketId`, pre-allocated by monitoreo.",
  payload: z.object({
    alertId: rmmId,
    ticketId: uuid,
    accountId: uuid,
    agentId: uuid,
    rmmAgentId: rmmId,
    hostname,
    siteName: z.string().min(1).optional(),
    kind: z.string().min(1).max(60),
    severity: z.literal("critical"),
    message: z.string().min(1).max(2000),
    at: dt,
    simulated: z.boolean(),
  }),
});

export const AlertaResuelta = defineEvent({
  type: "monitoreo.alerta.resuelta",
  version: 1,
  description: "The RMM resolved a critical alert; mesa auto-resolves ticket `ticketId` unless a person is working on it.",
  payload: z.object({
    alertId: rmmId,
    ticketId: uuid,
    accountId: uuid,
    agentId: uuid,
    hostname,
    resolvedAt: dt,
    resolvedBy: z.enum(["rmm", "tecnico"]),
    simulated: z.boolean(),
  }),
});

export const ConteoEquiposMensual = defineEvent({
  type: "monitoreo.conteo_equipos.mensual",
  version: 1,
  description: "Billable devices of an account for a month (counted_for_billing and seen in the DEVICE_ACTIVE_DAYS before windowEnd); clientes records the user count.",
  payload: z.object({
    accountId: uuid,
    period: periodSchema,
    count: z.number().int().nonnegative(),
    computedAt: dt,
    windowEnd: dt,
    agents: z.array(deviceCountAgentSchema),
  }),
});

export const RespaldoFallido = defineEvent({
  type: "monitoreo.respaldo.fallido",
  version: 1,
  description: "A backup check found a failed or stale backup (one event per agent per check run). The same ticketId repeats while the failure lasts.",
  payload: z.object({
    ticketId: uuid,
    checkId: uuid,
    accountId: uuid,
    agentId: uuid,
    rmmAgentId: rmmId,
    hostname,
    lastOkAt: dt.nullable(),
    lastCheckAt: dt,
    detail: z.string().max(2000).optional(),
    consecutiveFailures: z.number().int().positive(),
    maxAgeHours: z.number().int().positive(),
  }),
});

export const RespaldoEstado = defineEvent({
  type: "monitoreo.respaldo.estado",
  version: 1,
  description: "Daily backup status of every device of an account (input of the monthly report).",
  payload: z.object({
    accountId: uuid,
    period: periodSchema,
    generatedAt: dt,
    devices: z.array(z.object({ agentId: uuid, hostname, ok: z.boolean(), lastOkAt: dt.nullable(), detail: z.string().max(2000).optional() })),
  }),
});

export const EnlaceCaido = defineEvent({
  type: "monitoreo.enlace.caido",
  version: 1,
  description:
    "A site's internet link failed failureThreshold consecutive probes while the control target answered (downAt = first failed probe). mesa opens ticket `ticketId`; notificaciones warns the customer and files the carrier claim unless `reopened`.",
  payload: z.object({
    ticketId: uuid,
    incidentId: uuid,
    monitorId: uuid,
    accountId: uuid,
    siteId: uuid,
    siteName: z.string().min(1),
    siteAddress: z.string().min(1).optional(),
    company: z.string().min(1).optional(),
    target: z.string().min(1).max(500),
    method: linkMethodSchema,
    downAt: dt,
    detectedAt: dt,
    consecutiveFailures: z.number().int().positive(),
    /** A down within LINK_FLAP_WINDOW_MIN of a recovery reopens the previous incident (no new notice or claim). */
    reopened: z.boolean(),
    carrier: carrierSchema.optional(),
  }),
});

export const EnlaceRecuperado = defineEvent({
  type: "monitoreo.enlace.recuperado",
  version: 1,
  description:
    "The link answers again; mesa resolves ticket `ticketId`, notificaciones tells the customer. A1: `creditClaim` when the outage exceeded LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN (notificaciones asks the carrier for the prorated credit on the customer's behalf).",
  payload: z.object({
    ticketId: uuid,
    incidentId: uuid,
    monitorId: uuid,
    accountId: uuid,
    siteId: uuid,
    siteName: z.string().min(1),
    target: z.string().min(1).max(500),
    downAt: dt,
    upAt: dt,
    downtimeMin: z.number().int().nonnegative(),
    // A1, optional (v1 kept)
    siteAddress: z.string().min(1).optional(),
    company: z.string().min(1).optional(),
    carrier: carrierSchema.optional(),
    carrierClaimNumber: z.string().min(1).max(80).optional(),
    creditClaim: z.object({ thresholdMin: z.number().int().positive() }).optional(),
  }),
});

export const ParcheAplicado = defineEvent({
  type: "monitoreo.parche.aplicado",
  version: 1,
  description: "Patch installation result reported by the RMM (real adapter only).",
  payload: z.object({
    accountId: uuid,
    agentId: uuid,
    rmmAgentId: rmmId,
    hostname,
    at: dt,
    status: z.enum(["ok", "parcial", "fallido"]),
    patches: z.array(z.object({ name: z.string().min(1).max(300), kb: z.string().max(40).optional(), severity: z.string().max(40).optional() })),
  }),
});

export const InventarioActualizado = defineEvent({
  type: "monitoreo.inventario.actualizado",
  version: 1,
  description: "The agent set of an account changed (hourly RMM sync or simulator); mesa upserts its equipment with source rmm.",
  payload: z.object({
    accountId: uuid,
    syncedAt: dt,
    source: z.enum(["rmm", "simulado"]),
    equipment: z.array(rmmInventoryItemSchema),
  }),
});

export const AccesoRegistrado = defineEvent({
  type: "monitoreo.acceso.registrado",
  version: 1,
  description: "A remote session on a customer device (RMM audit log; real adapter or dev simulator). reportes shows it in the portal access log (Phase 5).",
  payload: z.object({
    accountId: uuid,
    agentId: uuid,
    hostname,
    technicianId: z.string().min(1).max(120),
    technicianName: z.string().min(1).max(120).optional(),
    action: z.string().min(1).max(120),
    at: dt,
    rmmSessionId: rmmId,
  }),
});

export const SondeoEstado = defineEvent({
  type: "monitoreo.sondeo.estado",
  version: 1,
  description: "The link-probe control target failed LINK_CONTROL_BLIND_RUNS runs in a row (ok=false: link monitoring is blind) or answers again (ok=true).",
  payload: z.object({
    ok: z.boolean(),
    since: dt,
    controlTarget: z.string().min(1).max(500),
    failedRuns: z.number().int().nonnegative(),
    blindMinutes: z.number().int().nonnegative().optional(),
  }),
});

export const MonitoreoConsultaRegistrada = defineEvent({
  type: "monitoreo.consulta.registrada",
  version: 1,
  description:
    "Phase 5: access to the account's monitoring data (agents, backups, links) through the API (throttled). Remote sessions on devices are monitoreo.acceso.registrado.",
  payload: customerDataAccessSchema,
});

export const monitoreoEvents = {
  AlertaCritica,
  AlertaResuelta,
  ConteoEquiposMensual,
  RespaldoFallido,
  RespaldoEstado,
  EnlaceCaido,
  EnlaceRecuperado,
  ParcheAplicado,
  InventarioActualizado,
  AccesoRegistrado,
  SondeoEstado,
  // Phase 5 (11 → 12)
  MonitoreoConsultaRegistrada,
} as const;
