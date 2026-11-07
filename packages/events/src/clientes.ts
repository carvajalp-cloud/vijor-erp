import { z } from "zod";

import { defineEvent, moneySchema, periodSchema } from "./envelope.js";
import { priceTermsSchema } from "./ventas.js"; // Phase 4; ventas.ts never imports clientes.ts

const dt = z.string().datetime({ offset: true });

export const contractKindSchema = z.enum(["soporte", "internet"]);

/** Phase 4: how a contract ends; absent = derived by consumers (garantia | no_renovacion | anticipada). */
export const contractExitSchema = z.enum(["garantia", "no_renovacion", "anticipada", "salida_sla", "incumplimiento_proveedor"]);
export type ContractExit = z.infer<typeof contractExitSchema>;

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
  description:
    "A contract starts: billing, help desk and monitoring learn plan, users and SLA. Phase 4: priceTerms/termMonths/templateVersion are the signed snapshot billing uses.",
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
    // Phase 3, optional (v1 kept)
    number: z.string().min(1).optional(),
    planName: z.string().min(1).optional(),
    /** Site names of an internet contract (clientes contracts.sites). */
    sites: z.array(z.string().min(1)).optional(),
    // Phase 4, optional (v1 kept): pass-through of ventas.contrato.firmado so billing never reads the catalogue
    priceTerms: priceTermsSchema.optional(),
    termMonths: z.number().int().positive().optional(),
    templateVersion: z.string().min(1).max(40).optional(),
    // §17 M1: the whole signed contract's monthlyTotal (ventas.contrato.firmado.monthlyTotal), same value on every row
    signedMonthlyTotal: moneySchema.optional(),
  }),
});

export const ContratoPorVencer = defineEvent({
  type: "clientes.contrato.por_vencer",
  version: 1,
  description: "60 days before the end of the term (notificaciones sends the renewal notice, A1; one per contract number).",
  payload: z.object({
    accountId: z.string().uuid(),
    contractId: z.string().uuid(),
    endAt: z.string().datetime({ offset: true }),
    daysLeft: z.number().int().nonnegative(),
    // A1, optional (v1 kept)
    number: z.string().min(1).optional(),
    kind: contractKindSchema.optional(),
    termMonths: z.number().int().positive().optional(),
    autoRenew: z.boolean().optional(),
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
    // Phase 4, optional (v1 kept)
    exit: contractExitSchema.optional(),
    renewedCount: z.number().int().nonnegative().optional(),
    number: z.string().min(1).optional(),
  }),
});

export const accountStatusSchema = z.enum(["activo", "suspendido", "cancelado"]);
export const contractStatusSchema = z.enum(["activo", "por_vencer", "renovado", "cancelado"]);

export const contractSnapshotSchema = z.object({
  contractId: z.string().uuid(),
  salesContractId: z.string().uuid(),
  number: z.string().min(1),
  kind: contractKindSchema,
  planCode: z.string().min(1),
  planName: z.string().min(1),
  users: z.number().int().nonnegative(),
  visitsIncluded: z.number().int().nonnegative(),
  slaPolicy: slaPolicySchema,
  sites: z.array(z.string().min(1)),
  startAt: dt,
  endAt: dt,
  status: contractStatusSchema,
  effectiveEndAt: dt.optional(),
});

export const CuentaActualizada = defineEvent({
  type: "clientes.cuenta.actualizada",
  version: 1,
  description:
    "Snapshot of an account (identity, contacts without credentials, sites, contracts, status) on republish, status change or a new contract for an existing account. Consumers upsert; nobody sends a welcome on it.",
  payload: z.object({
    accountId: z.string().uuid(),
    company: z.string().min(1),
    ruc: z.string().min(1),
    dv: z.string().min(1),
    leadId: z.string().uuid().optional(),
    billingEmail: z.string().email(),
    whatsapp: z.string().min(6),
    status: accountStatusSchema,
    contacts: z.array(
      z.object({
        contactId: z.string().uuid(),
        name: z.string().min(1),
        role: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().email().optional(),
        portalAccess: z.boolean(),
      }),
    ),
    sites: z.array(z.object({ siteId: z.string().uuid(), name: z.string().min(1), address: z.string().min(1), onsiteCoverage: z.boolean() })),
    contracts: z.array(contractSnapshotSchema),
    reason: z.enum(["republish", "estado", "contrato_nuevo"]),
  }),
});

export const UsuariosActualizados = defineEvent({
  type: "clientes.usuarios.actualizados",
  version: 1,
  description: "The monthly device count exceeds the contracted users of the support contract; billing charges the extra users (Phase 4).",
  payload: z.object({
    accountId: z.string().uuid(),
    contractId: z.string().uuid(),
    period: periodSchema,
    users: z.number().int().nonnegative(),
    contractedUsers: z.number().int().nonnegative(),
    billedUsers: z.number().int().nonnegative(),
    source: z.enum(["rmm_count", "manual"]),
  }),
});

export const clientesEvents = { CuentaCreada, ContratoActivado, ContratoPorVencer, ContratoRenovado, ContratoCancelado, CuentaActualizada, UsuariosActualizados } as const;
