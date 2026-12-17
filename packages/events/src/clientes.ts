import { z } from "zod";

import { customerDataAccessSchema } from "./common.js";
import { avisoOperacionSchema, defineEvent, moneySchema, periodSchema } from "./envelope.js";
import { priceTermsSchema } from "./ventas.js"; // Phase 4; ventas.ts never imports clientes.ts

const dt = z.string().datetime({ offset: true });

/**
 * A3 widening (2026-11-21, ADR-0017): "productos" = the row of a signed contract that carries its "Otros productos y
 * servicios" lines (0 users, 0 visits, no sites). Consumer-first: every consumer of clientes events before clientes.
 */
/** A4 (Phase 9) widening: `servicios` = the 2027 services row (consumer-first: mesa, facturacion, reportes, integraciones before clientes). */
export const contractKindSchema = z.enum(["soporte", "internet", "productos", "servicios"]);
export type ContractKind = z.infer<typeof contractKindSchema>;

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
    /**
     * An existing customer registered by hand in the ERP (no signed contract yet). `welcome: false` = notificaciones
     * skips the "bienvenida_cliente" message (the portal access message still goes). Absent = signed contract.
     */
    origin: z.enum(["contrato", "manual"]).optional(),
    welcome: z.boolean().optional(),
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
  description:
    "The monthly count (NetOps usage since Phase 8; RMM device count before) changed and exceeds, or exceeded, the contracted users of the support contract; billing charges the extra users (Phase 4).",
  payload: z.object({
    accountId: z.string().uuid(),
    contractId: z.string().uuid(),
    period: periodSchema,
    users: z.number().int().nonnegative(),
    contractedUsers: z.number().int().nonnegative(),
    billedUsers: z.number().int().nonnegative(),
    /** `rmm_count` is historical (Phase ≤ 7); `netops_count` since Phase 8 (ADR-0016). */
    source: z.enum(["rmm_count", "manual", "netops_count"]),
  }),
});

export const ClientesConsultaRegistrada = defineEvent({
  type: "clientes.consulta.registrada",
  version: 1,
  description: "Phase 5: someone (staff or a portal user) read or changed this account's data in clientes (throttled, 10 min); reportes stores it in the access log.",
  payload: customerDataAccessSchema,
});

// ── Phase 5: Microsoft 365 through the Graph adapter (CONTRACT §3.3) ─────────
export const m365ActionSchema = z.enum(["alta", "baja"]);
export const m365ChangeStatusSchema = z.enum(["aplicado", "fallido"]);

export const MicrosoftUsuarioCambiado = defineEvent({
  type: "clientes.microsoft.usuario_cambiado",
  version: 1,
  description:
    "Phase 5: a Microsoft 365 user was created (alta) or blocked (baja) through the Graph adapter, or the attempt failed. mesa records ticket `ticketId` (resolved when aplicado, open when fallido); reportes logs it. Never carries a password.",
  payload: z.object({
    changeId: z.string().uuid(),
    ticketId: z.string().uuid(),
    accountId: z.string().uuid(),
    company: z.string().min(1).optional(),
    action: m365ActionSchema,
    status: m365ChangeStatusSchema,
    userPrincipalName: z.string().email().max(200),
    displayName: z.string().min(1).max(120),
    errorCode: z.string().min(1).max(60).optional(),
    requestedBy: z.object({
      /** "staff" + app "erp" = staff alta/baja from the ERP (§19 minor 14). */
      kind: z.enum(["cliente", "staff"]),
      sub: z.string().min(1).max(120),
      name: z.string().min(1).max(120).optional(),
      app: z.enum(["portal", "erp"]),
    }),
    licensedUsers: z.number().int().nonnegative(),
    enabledUsers: z.number().int().nonnegative(),
    at: z.string().datetime({ offset: true }),
    simulated: z.boolean(),
  }),
});

export type M365Action = z.infer<typeof m365ActionSchema>;
export type M365ChangeStatus = z.infer<typeof m365ChangeStatusSchema>;

export const ClientesAvisoOperacion = defineEvent({
  type: "clientes.aviso.operacion",
  version: 1,
  description: "Plan B: staff notice from clientes (third-party renewals coming due).",
  payload: avisoOperacionSchema,
});

export const clientesEvents = {
  ClientesAvisoOperacion,
  CuentaCreada,
  ContratoActivado,
  ContratoPorVencer,
  ContratoRenovado,
  ContratoCancelado,
  CuentaActualizada,
  UsuariosActualizados,
  // Phase 5 (7 → 9)
  ClientesConsultaRegistrada,
  MicrosoftUsuarioCambiado,
} as const;
