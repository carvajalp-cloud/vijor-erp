import { z } from "zod";

import { defineEvent } from "./envelope.js";

export const contractKindSchema = z.enum(["soporte", "internet"]);

export const slaPolicySchema = z.object({
  responseMin: z.number().int().positive(),
  onsiteNextBusinessDay: z.boolean(),
});

export const CuentaCreada = defineEvent({
  type: "clientes.cuenta.creada",
  version: 1,
  description: "First contract signed: the account, its contacts and sites exist; portal users were provisioned in Keycloak.",
  payload: z.object({
    accountId: z.string().uuid(),
    company: z.string().min(1),
    ruc: z.string().min(1),
    dv: z.string().min(1),
    leadId: z.string().uuid().optional(),
    billingEmail: z.string().email(),
    whatsapp: z.string().min(6),
    contacts: z.array(
      z.object({
        contactId: z.string().uuid(),
        name: z.string().min(1),
        role: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().email().optional(),
        portalAccess: z.boolean(),
        keycloakUserId: z.string().optional(),
        /** Only present when a portal user was just created; notificaciones delivers it once. */
        temporaryPassword: z.string().optional(),
      }),
    ),
    sites: z.array(z.object({ siteId: z.string().uuid(), name: z.string().min(1), address: z.string().min(1), onsiteCoverage: z.boolean() })),
    keycloakUserIds: z.array(z.string()),
  }),
});

export const ContratoActivado = defineEvent({
  type: "clientes.contrato.activado",
  version: 1,
  description: "A contract starts: billing, help desk and monitoring learn plan, users and SLA.",
  payload: z.object({
    accountId: z.string().uuid(),
    contractId: z.string().uuid(),
    salesContractId: z.string().uuid(),
    kind: contractKindSchema,
    planCode: z.string().min(1),
    users: z.number().int().nonnegative(),
    visitsIncluded: z.number().int().nonnegative(),
    slaPolicy: slaPolicySchema,
    startAt: z.string().datetime({ offset: true }),
    endAt: z.string().datetime({ offset: true }),
    autoRenew: z.boolean(),
    promoCode: z.string().optional(),
  }),
});

export const ContratoPorVencer = defineEvent({
  type: "clientes.contrato.por_vencer",
  version: 1,
  description: "60 days before the end of the term.",
  payload: z.object({
    accountId: z.string().uuid(),
    contractId: z.string().uuid(),
    endAt: z.string().datetime({ offset: true }),
    daysLeft: z.number().int().nonnegative(),
  }),
});

export const ContratoRenovado = defineEvent({
  type: "clientes.contrato.renovado",
  version: 1,
  description: "Automatic renewal for another term.",
  payload: z.object({
    accountId: z.string().uuid(),
    contractId: z.string().uuid(),
    newEndAt: z.string().datetime({ offset: true }),
  }),
});

export const ContratoCancelado = defineEvent({
  type: "clientes.contrato.cancelado",
  version: 1,
  description: "Cancellation recorded; `withinGuarantee` tells billing to issue the automatic credit note.",
  payload: z.object({
    accountId: z.string().uuid(),
    contractId: z.string().uuid(),
    kind: contractKindSchema,
    cancelledAt: z.string().datetime({ offset: true }),
    effectiveAt: z.string().datetime({ offset: true }),
    withinGuarantee: z.boolean(),
    reason: z.string().max(500).optional(),
  }),
});

export const clientesEvents = { CuentaCreada, ContratoActivado, ContratoPorVencer, ContratoRenovado, ContratoCancelado } as const;
