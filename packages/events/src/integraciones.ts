/**
 * Phase 8 (ADR-0016): events produced by services/integraciones — normalized facts received from Vijor NetOps (or a
 * future external tool). Consumers: mesa (`mesa-on-integraciones`), clientes (`clientes-on-integraciones`), reportes
 * (`reportes-on-integraciones`). NetOps payloads never leave integraciones.
 */
import { z } from "zod";

import { customerDataAccessSchema } from "./common.js";
import { defineEvent, periodSchema } from "./envelope.js";

const uuid = z.string().uuid();
const dt = z.string().datetime({ offset: true });
/** An id assigned by NetOps (opaque). */
const externalId = z.string().min(1).max(120);

/** NetOps ticket kinds the ERP distinguishes; anything else arrives as `other` with the raw kind in `kindRaw`. */
export const netopsTicketKindSchema = z.enum(["link_down", "device_alert", "backup_failed", "config_backup_failed", "security_alert", "other"]);
export const netopsSeveritySchema = z.enum(["critical", "high", "warning", "info"]);
export const netopsLinkSchema = z.object({ label: z.string().min(1).max(80), url: z.string().url().max(2000) });
/** Remote-access actions as the access log shows them (portal sentences `sentences.remote.<action>`). */
export const remoteAccessActionSchema = z.enum(["sesion_remota", "comando", "script", "otro"]);
export const netopsTicketUpdateActionSchema = z.enum(["nota", "resuelto", "reclamo_operador"]);

export const IntegracionTicketSolicitado = defineEvent({
  type: "integraciones.ticket.solicitado",
  version: 1,
  description:
    "NetOps asked for human attention (ticket.requested: critical alert, link down, failed backup…). mesa opens ticket `ticketId` (pre-allocated by integraciones, uuid v7) in the single queue, channel monitor, external_ref netops:<externalId>; idempotent by both.",
  payload: z.object({
    ticketId: uuid,
    externalId,
    source: z.literal("netops"),
    accountId: uuid,
    siteId: uuid.optional(),
    siteName: z.string().min(1).max(200).optional(),
    kind: netopsTicketKindSchema,
    kindRaw: z.string().min(1).max(60),
    severity: netopsSeveritySchema,
    title: z.string().min(1).max(200),
    detail: z.string().max(4000).optional(),
    startedAt: dt,
    receivedAt: dt,
    links: z.array(netopsLinkSchema).max(10),
    simulated: z.boolean(),
  }),
});

export const IntegracionTicketActualizado = defineEvent({
  type: "integraciones.ticket.actualizado",
  version: 1,
  description:
    "NetOps updated or resolved a ticket it requested (ticket.updated, incident.resolved) or reported the carrier claim of its incident (carrier.claim.updated). mesa adds a note, or resolves the ticket unless a person is working on it (esperando_cliente, en_sitio → note only).",
  payload: z.object({
    ticketId: uuid,
    externalId,
    action: netopsTicketUpdateActionSchema,
    at: dt,
    note: z.string().min(1).max(2000),
    resolution: z
      .object({ resolvedAt: dt, durationMin: z.number().int().nonnegative(), cause: z.string().max(2000).optional(), rfoUrl: z.string().url().max(2000).optional() })
      .optional(),
    claim: z.object({ claimNumber: z.string().min(1).max(80), creditRequested: z.boolean(), siteId: uuid.optional() }).optional(),
    simulated: z.boolean(),
  }),
});

export const IntegracionUsoMensual = defineEvent({
  type: "integraciones.uso.mensual",
  version: 1,
  description:
    "NetOps' monthly usage of an account (usage.monthly). clientes takes `devicesCounted` (managed end-user devices, servers excluded unless billable — the signed contract counts devices) as the counted users of the support contract (billed = max(contracted, counted)) and publishes clientes.usuarios.actualizados {source netops_count}; `usersCounted` and `servers` are informative. `revision` grows when NetOps corrects the same period.",
  payload: z.object({
    accountId: uuid,
    period: periodSchema,
    usersCounted: z.number().int().nonnegative(),
    devicesCounted: z.number().int().nonnegative(),
    servers: z.number().int().nonnegative(),
    detailUrl: z.string().url().max(2000).optional(),
    revision: z.number().int().positive(),
    receivedAt: dt,
    simulated: z.boolean(),
  }),
});

export const IntegracionAccesoRegistrado = defineEvent({
  type: "integraciones.acceso.registrado",
  version: 1,
  description:
    "A remote access to a customer device audited by NetOps (access.recorded). reportes stores it in the access log (source sesion_remota, id = accessId).",
  payload: z.object({
    /** `netops:<NetOps id>` or `netops-delivery:<X-NetOps-Delivery>` when NetOps sent no id. */
    accessId: z.string().min(1).max(160),
    accountId: uuid,
    at: dt,
    technicianId: z.string().min(1).max(120),
    technicianName: z.string().min(1).max(120).optional(),
    device: z.string().min(1).max(120),
    action: remoteAccessActionSchema,
    actionRaw: z.string().min(1).max(60),
    simulated: z.boolean(),
  }),
});

export const IntegracionInformeTecnicoPublicado = defineEvent({
  type: "integraciones.informe_tecnico.publicado",
  version: 1,
  description:
    "NetOps published the technical monthly report of an account (report.published). reportes links it from the commercial monthly report of the same period (last one wins).",
  payload: z.object({
    accountId: uuid,
    period: periodSchema,
    url: z.string().url().max(2000),
    publishedAt: dt,
    simulated: z.boolean(),
  }),
});

export const IntegracionesConsultaRegistrada = defineEvent({
  type: "integraciones.consulta.registrada",
  version: 1,
  description: "Phase 8: staff read an account's NetOps data in integraciones (throttled 10 min, kit @CustomerData, resource monitoreo); reportes stores it in the access log.",
  payload: customerDataAccessSchema,
});

export const integracionesEvents = {
  IntegracionTicketSolicitado,
  IntegracionTicketActualizado,
  IntegracionUsoMensual,
  IntegracionAccesoRegistrado,
  IntegracionInformeTecnicoPublicado,
  IntegracionesConsultaRegistrada,
} as const;
