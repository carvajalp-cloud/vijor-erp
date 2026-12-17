import { ITEM_DESCRIPTION_MAX, ITEM_KINDS, MAX_ITEMS } from "@vijor/events";
import { z } from "zod";

import { LINE_KINDS } from "../domain/proposal.js";
import { ACTIVITY_KINDS, ACTIVITY_OUTCOMES, FUNNEL_STEPS, LOST_REASONS, PROSPECT_SOURCES } from "../domain/prospecting.js";
import { MAX_INVENTORY_SERVERS, MAX_PROPOSAL_SERVERS, SERVER_PLAN_CODES, SERVER_ROLES } from "../domain/servers.js";

/** Phase 6 (D28, §5.3): click ids arrive as their kind only, never their value. */
const clickIdKind = z.enum(["gclid", "fbclid", "msclkid"]);
const touchFields = {
  source: z.string().max(200).optional(),
  medium: z.string().max(200).optional(),
  campaign: z.string().max(200).optional(),
  content: z.string().max(200).optional(),
  term: z.string().max(200).optional(),
  referrer: z.string().max(500).optional(),
  landingPath: z.string().max(500).optional(),
  clickIdKind: clickIdKind.optional(),
  at: z.string().datetime({ offset: true }).optional(),
};

/** Flat fields = last non-direct touch (Phase 1); `firstTouch` = first visit (Phase 6). Unknown keys are stripped at both levels. */
const attribution = z
  .object({
    ...touchFields,
    firstTouch: z.object(touchFields).partial().optional(),
  })
  .partial()
  .optional();

const publicBase = {
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().max(160).optional(),
  email: z.string().trim().toLowerCase().max(160).optional(),
  phone: z.string().trim().max(40).optional(),
  message: z.string().trim().max(2000).optional(),
  need: z.enum(["internet", "soporte", "combo", "otros"]).optional(),
  attribution,
  /** Brief §3: explicit consent on every public form. */
  consent: z.literal(true, { errorMap: () => ({ message: "consent is required" }) }),
  /** Honeypot: must stay empty (a bot fills it). */
  website: z.string().max(200).optional(),
  turnstileToken: z.string().max(4000).optional(),
};

export const createLeadBody = z
  .object({
    kind: z.enum(["cobertura", "planes", "cotizacion", "contacto"]),
    ...publicBase,
    users: z.number().int().min(1).max(500).optional(),
    zone: z.string().trim().max(200).optional(),
    planCode: z.string().trim().max(40).optional(),
    productSlug: z.string().trim().max(80).optional(),
    /**
     * Plan C (2026-12-17): the site's self-quote. Only list-priced services on the customer's own internet; internet,
     * equipment, Microsoft 365 and «otros» stay a normal lead that Pablo quotes.
     */
    selfQuote: z
      .object({
        services: z.array(z.enum(["vigilado", "respaldo", "seguridad", "asistente_365", "wifi_resenas"])).min(1).max(5),
        sites: z.number().int().min(1).max(10),
        users: z.number().int().min(0).max(500),
        /** «Siempre en línea» (respaldo) needs a second link: the customer's own one, or Pablo quotes Internet Vijor. */
        hasSecondLink: z.boolean().optional(),
      })
      .strict()
      .optional(),
    /** Phase 14: the server inventory of a «servidores» request (name, system and version, role, internet-facing). */
    servers: z
      .array(
        z
          .object({
            name: z.string().trim().max(80).optional(),
            os: z.string().trim().min(1).max(80),
            role: z.enum(SERVER_ROLES).optional(),
            internet: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_INVENTORY_SERVERS)
      .optional(),
  })
  .strict()
  .refine((b) => !!b.email || !!b.phone, { message: "phone or email is required", path: ["phone"] });
export type CreateLeadBody = z.infer<typeof createLeadBody>;

export const visitRequestBody = z
  .object({
    ...publicBase,
    phone: z.string().trim().min(6).max(40), // the technician needs a phone to confirm
    address: z.string().trim().min(6).max(300),
    startAt: z.coerce.date(),
    users: z.number().int().min(1).max(500).optional(),
  })
  .strict();
export type VisitRequestBody = z.infer<typeof visitRequestBody>;

export const tokenQuery = z.string().regex(/^[0-9a-f]{48}$/);
export const uuidParam = z.string().uuid();
export const cancelBody = z.object({ reason: z.string().trim().max(500).optional() }).strict().optional();

export const listLeadsQuery = z
  .object({
    stage: z.enum(["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido", "spam"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    // Phase 8 filters
    funnelStep: z.enum(FUNNEL_STEPS).optional(),
    priority: z.coerce.number().int().min(1).max(3).optional(),
    owner: z.string().max(120).optional(),
    sector: z.string().trim().max(80).optional(),
    q: z.string().trim().max(120).optional(),
    batch: z.string().uuid().optional(),
  })
  .strict();
export type ListLeadsQuery = z.infer<typeof listLeadsQuery>;

// ── Phase 2: pipeline, quotes, contracts, signature ───────────────────────────

export const manualLeadBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    company: z.string().trim().max(160).optional(),
    phone: z.string().trim().max(40).optional(),
    email: z.string().trim().toLowerCase().max(160).optional(),
    need: z.enum(["internet", "soporte", "combo", "otros"]).default("otros"),
    source: z.enum(["whatsapp", "email", "manual"]).default("manual"),
    message: z.string().trim().max(2000).optional(),
    users: z.number().int().min(1).max(500).optional(),
    // Phase 8: the prospect card (optional; a prospect may come with LinkedIn only)
    ...prospectFields(),
  })
  .strict()
  .refine((b) => !!b.email || !!b.phone || !!b.linkedinUrl, { message: "phone, email or LinkedIn is required", path: ["phone"] });
export type ManualLeadBody = z.infer<typeof manualLeadBody>;

export const updateLeadBody = z
  .object({
    stage: z.enum(["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido", "spam"]).optional(),
    ownerId: z.string().max(120).nullable().optional(),
    lostReason: z.string().trim().max(500).optional(),
    company: z.string().trim().max(160).optional(),
    contactName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().max(40).optional(),
    email: z.string().trim().toLowerCase().max(160).optional(),
    // Phase 8
    assignToMe: z.literal(true).optional(),
    ownerName: z.string().trim().max(120).nullable().optional(),
    funnelStep: z.enum(FUNNEL_STEPS).nullable().optional(),
    lostReasonCode: z.enum(LOST_REASONS).optional(),
    ...nullableProspectFields(),
  })
  .strict();
export type UpdateLeadBody = z.infer<typeof updateLeadBody>;

function prospectFields() {
  return {
    contactRole: z.string().trim().max(120).optional(),
    ruc: z.string().trim().max(40).optional(),
    sector: z.string().trim().max(80).optional(),
    employees: z.number().int().min(0).max(10_000_000).optional(),
    sites: z.number().int().min(0).max(100_000).optional(),
    province: z.string().trim().max(80).optional(),
    linkedinUrl: z.string().trim().url().max(300).optional(),
    website: z.string().trim().url().max(300).optional(),
    signal: z.string().trim().max(300).optional(),
    signalAt: z.coerce.date().optional(),
    prospectSource: z.enum(PROSPECT_SOURCES).optional(),
    priority: z.number().int().min(1).max(3).optional(),
    estimatedValue: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).optional(),
  };
}
function nullableProspectFields() {
  const f = prospectFields();
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.unwrap().nullable().optional()])) as {
    [K in keyof typeof f]: z.ZodOptional<z.ZodNullable<(typeof f)[K] extends z.ZodOptional<infer T> ? T : never>>;
  };
}

export const importLeadsBody = z
  .object({
    filename: z.string().trim().max(200).optional(),
    /** The CSV text (UTF-8). ≤ 1000 rows are read; the browser uploads it through the ERP server action. */
    csv: z.string().min(1).max(2_000_000),
    /** Preview only: parse and find duplicates without writing anything. */
    dryRun: z.boolean().default(false),
    /** Who owns the imported prospects; default the importer. */
    ownerId: z.string().max(120).optional(),
    ownerName: z.string().trim().max(120).optional(),
  })
  .strict();
export type ImportLeadsBody = z.infer<typeof importLeadsBody>;

export const activityBody = z
  .object({
    kind: z.enum(ACTIVITY_KINDS),
    outcome: z.enum(ACTIVITY_OUTCOMES).optional(),
    subject: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(4000).optional(),
    /** A touch that already happened (default now when `dueAt` is absent). */
    doneAt: z.coerce.date().optional(),
    /** A pending task. With `doneAt` too, the touch is logged and this becomes the next step. */
    dueAt: z.coerce.date().optional(),
    /** The next step logged together with a touch (manual rule: no opportunity without a next step and a date). */
    next: z
      .object({ kind: z.enum(ACTIVITY_KINDS), dueAt: z.coerce.date(), subject: z.string().trim().max(200).optional() })
      .strict()
      .optional(),
  })
  .strict();
export type ActivityBody = z.infer<typeof activityBody>;

export const completeActivityBody = z
  .object({
    outcome: z.enum(ACTIVITY_OUTCOMES).optional(),
    notes: z.string().trim().max(4000).optional(),
    next: z
      .object({ kind: z.enum(ACTIVITY_KINDS), dueAt: z.coerce.date(), subject: z.string().trim().max(200).optional() })
      .strict()
      .optional(),
  })
  .strict();
export type CompleteActivityBody = z.infer<typeof completeActivityBody>;

export const rescheduleActivityBody = z.object({ dueAt: z.coerce.date() }).strict();

export const pendingQuery = z
  .object({
    /** `me` (default) = the caller's tasks; `all` = everyone's (admin and the supervisora's daily review). */
    scope: z.enum(["me", "all"]).default("me"),
    owner: z.string().max(120).optional(),
    days: z.coerce.number().int().min(0).max(60).default(7),
  })
  .strict();
export type PendingQuery = z.infer<typeof pendingQuery>;

export const weeklyQuery = z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

const proposalLine = z
  .object({
    kind: z.enum(LINE_KINDS),
    description: z.string().trim().min(2).max(300),
    sku: z.string().trim().max(80).optional(),
    qty: z.union([z.number(), z.string().regex(/^\d{1,6}(\.\d{1,2})?$/)]),
    unitCost: z.union([z.number(), z.string().regex(/^\d{1,10}(\.\d{1,4})?$/)]),
    unitPrice: z.union([z.number(), z.string().regex(/^\d{1,10}(\.\d{1,4})?$/)]),
    taxable: z.boolean().optional(),
  })
  .strict();

export const proposalBody = z
  .object({
    title: z.string().trim().min(3).max(200),
    lines: z.array(proposalLine).min(1).max(100),
    taxRate: z.string().regex(/^0(\.\d{1,4})?$/).optional(),
    validDays: z.number().int().min(1).max(90).optional(),
    paymentTerms: z.string().trim().max(500).optional(),
    deliveryTerms: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type ProposalBody = z.infer<typeof proposalBody>;

export const proposalPreviewBody = z.object({ lines: z.array(proposalLine).min(1).max(100), taxRate: z.string().regex(/^0(\.\d{1,4})?$/).optional() }).strict();

export const proposalActionBody = z
  .object({
    action: z.enum(["enviar_a_aprobacion", "aprobar", "devolver", "marcar_enviada", "aceptar", "rechazar", "anular"]),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type ProposalActionBody = z.infer<typeof proposalActionBody>;

export const listProposalsQuery = z
  .object({
    status: z.enum(["borrador", "por_aprobar", "aprobada", "enviada", "aceptada", "rechazada", "anulada"]).optional(),
    leadId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type ListProposalsQuery = z.infer<typeof listProposalsQuery>;

export const noteBody = z.object({ text: z.string().trim().min(1).max(2000) }).strict();

export const quoteRequestBody = z
  .object({
    supportPlanCode: z.string().trim().max(40).optional(),
    users: z.number().int().min(1).max(500).optional(),
    internetSites: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    /** A2: resold link (concession ASEP No. 500) of a Conecta site; the price is entered by sales (pre-ITBMS, monthly). */
    internetLinks: z
      .array(
        z
          .object({
            site: z.string().trim().min(1).max(120),
            monthlyPrice: z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, "precio mensual en dólares, hasta 2 decimales"),
            speedMbps: z.number().int().min(1).max(100_000),
            carrier: z.string().trim().min(2).max(80),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    addons: z.array(z.object({ code: z.string().trim().min(1).max(40), qty: z.number().int().min(1).max(500) })).max(20).optional(),
    /** A3 (ADR-0017): other products and services; the unit price is typed by sales (pre-ITBMS, no list price). */
    items: z
      .array(
        z
          .object({
            kind: z.enum(ITEM_KINDS),
            description: z.string().trim().min(1, "escribe la descripción").max(ITEM_DESCRIPTION_MAX),
            qty: z.number().int().min(1).max(10_000),
            unitPrice: z
              .string()
              .trim()
              .regex(/^\d{1,6}(\.\d{1,2})?$/, "precio unitario en dólares, hasta 2 decimales")
              .refine((v) => Number(v) > 0, "el precio debe ser mayor que 0"),
            billing: z.enum(["unico", "mensual"]),
          })
          .strict(),
      )
      .max(MAX_ITEMS)
      .optional(),
    includeInstallation: z.boolean().default(true),
    /** quote (and its contract and invoices) without ITBMS: rate 0 */
    withoutItbms: z.boolean().optional(),
    validDays: z.number().int().min(1).max(90).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((b) => !!b.supportPlanCode || (b.internetSites?.length ?? 0) > 0 || (b.items?.length ?? 0) > 0, {
    message: "a support plan, an internet site or at least one product line is required",
    path: ["supportPlanCode"],
  });
export type QuoteRequestBody = z.infer<typeof quoteRequestBody>;

/** Pablo 17-12: on the public page the customer changes quantities only (0 removes an add-on or an item). */
export const publicQuantitiesBody = z
  .object({
    users: z.number().int().min(1).max(500).optional(),
    addons: z.array(z.object({ code: z.string().trim().min(1).max(40), qty: z.number().int().min(0).max(500) }).strict()).max(20).optional(),
    items: z.array(z.object({ index: z.number().int().min(0).max(100), qty: z.number().int().min(0).max(10_000) }).strict()).max(100).optional(),
  })
  .strict();
export type PublicQuantitiesBody = z.infer<typeof publicQuantitiesBody>;

export const acceptQuoteBody = z
  .object({
    company: z.string().trim().min(2).max(160),
    ruc: z.string().trim().min(3).max(40),
    dv: z.string().trim().min(1).max(4),
    legalRepresentative: z.string().trim().min(2).max(120),
    billingEmail: z.string().trim().toLowerCase().email().max(160),
    whatsapp: z.string().trim().min(6).max(40),
    sites: z.array(z.object({ name: z.string().trim().min(1).max(120), address: z.string().trim().min(6).max(300) })).min(1).max(50),
    contacts: z
      .array(z.object({ name: z.string().trim().min(2).max(120), role: z.string().trim().max(80).optional(), phone: z.string().trim().max(40).optional(), email: z.string().trim().toLowerCase().email().max(160).optional(), portalAccess: z.boolean().default(true) }))
      .max(10)
      .optional(),
    /** A1 (D29): optional contact that also receives the security and personal-data notices. */
    securityContactEmail: z.string().trim().toLowerCase().email().max(160).optional(),
    consent: z.literal(true),
    website: z.string().max(200).optional(),
    turnstileToken: z.string().max(4000).optional(),
  })
  .strict();
export type AcceptQuoteBody = z.infer<typeof acceptQuoteBody>;

export const otpRequestBody = z.object({ channel: z.enum(["whatsapp", "email"]).default("whatsapp") }).strict();
export const signBody = z
  .object({
    code: z.string().regex(/^\d{6}$/),
    signerName: z.string().trim().min(2).max(120),
    signerIdType: z.enum(["cedula", "pasaporte", "ruc"]),
    signerIdNumber: z.string().trim().min(3).max(40),
    signerRole: z.string().trim().min(2).max(80),
    accepted: z.literal(true),
    authorityDeclared: z.literal(true),
    remoteAccessAuthorized: z.literal(true),
  })
  .strict();
export type SignBody = z.infer<typeof signBody>;
export const allowEmailOtpBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
export type AllowEmailOtpBody = z.infer<typeof allowEmailOtpBody>;

// ── A1: extra-visit quotes (D10) ──────────────────────────────────────────────
export const acceptExtraVisitBody = z
  .object({ consent: z.literal(true), website: z.string().max(200).optional(), turnstileToken: z.string().max(4000).optional() })
  .strict();
export type AcceptExtraVisitBody = z.infer<typeof acceptExtraVisitBody>;
export const rejectExtraVisitBody = z
  .object({ reason: z.string().trim().min(1).max(500).optional(), website: z.string().max(200).optional(), turnstileToken: z.string().max(4000).optional() })
  .strict();
export type RejectExtraVisitBody = z.infer<typeof rejectExtraVisitBody>;
export const listQuotesQuery = z
  .object({
    leadId: z.string().uuid().optional(),
    kind: z.enum(["plan", "visita_extra"]).optional(),
    visitId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type ListQuotesQuery = z.infer<typeof listQuotesQuery>;

// ── A4 (Phase 9): 2027 service proposals ────────────────────────────────────
const money2 = z.union([z.number().nonnegative(), z.string().regex(/^\d{1,8}(\.\d{1,2})?$/)]).transform((v) => (typeof v === "number" ? v.toFixed(2) : v));
export const serviceProposalBody = z
  .object({
    preset: z.enum(["vigilado", "negocio_seguro", "siempre_abierto"]).optional(),
    services: z.array(z.enum(["vigilado", "respaldo", "seguridad", "asistente_365", "wifi_resenas"])).max(5).optional(),
    sites: z.number().int().min(1).max(50),
    users: z.number().int().min(0).max(10_000),
    usesOwnInternet: z.boolean(),
    internetLinks: z
      .array(z.object({ site: z.number().int().min(1).max(50), role: z.enum(["principal", "segundo"]), carrierCode: z.string().trim().min(1).max(40), carrierCost: money2, price: money2.optional(), dedicated: z.boolean().optional() }).strict())
      .max(100)
      .optional(),
    ownSecondLink: z.object({ description: z.string().trim().min(2).max(200) }).strict().optional(),
    equipment: z
      .array(z.object({ description: z.string().trim().min(2).max(200), qty: z.number().int().min(1).max(1000), unitCost: money2, unitPrice: money2 }).strict())
      .max(30)
      .optional(),
    /** O2: Microsoft 365 licences (monthly) */
    licenses: z
      .array(z.object({ description: z.string().trim().min(2).max(200), qty: z.number().int().min(1).max(10_000), unitCost: money2, unitPrice: money2 }).strict())
      .max(10)
      .optional(),
    installationPrice: money2.optional(),
    /** A5: the one-time block paid once (1) or in 3 monthly instalments (default) */
    nrcInstallments: z.union([z.literal(1), z.literal(3)]).optional(),
    discounts: z.array(z.object({ block: z.enum(["nrc", "mrc"]), amount: money2, reason: z.string().trim().min(3).max(300) }).strict()).max(2).optional(),
    /** Phase 14: servers per plan; with no package or service picked, a «solo servidores» proposal */
    servers: z.array(z.object({ plan: z.enum(SERVER_PLAN_CODES), qty: z.number().int().min(1).max(MAX_PROPOSAL_SERVERS) }).strict()).max(3).optional(),
  })
  .strict();
export type ServiceProposalBody = z.infer<typeof serviceProposalBody>;

export const serviceProposalActionBody = z.object({ action: z.enum(["aprobar", "devolver", "anular"]), note: z.string().trim().max(1000).optional() }).strict();
export type ServiceProposalActionBody = z.infer<typeof serviceProposalActionBody>;

export const serviceProposalSendBody = z.object({ channel: z.enum(["whatsapp", "email"]) }).strict();
export type ServiceProposalSendBody = z.infer<typeof serviceProposalSendBody>;

export const listServiceProposalsQuery = z
  .object({
    status: z.enum(["borrador", "por_aprobar", "aprobada", "enviada", "aceptada", "rechazada", "anulada"]).optional(),
    leadId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type ListServiceProposalsQuery = z.infer<typeof listServiceProposalsQuery>;

export const listCommissionsQuery = z.object({ status: z.enum(["por_pagar", "liberada", "pagada", "anulada"]).optional(), ownerId: z.string().max(200).optional() }).strict();
export type ListCommissionsQuery = z.infer<typeof listCommissionsQuery>;
export const commissionActionBody = z.object({ action: z.enum(["pagar", "anular"]), note: z.string().trim().max(1000).optional() }).strict();
export type CommissionActionBody = z.infer<typeof commissionActionBody>;

export const sellerProfileBody = z
  .object({ commissionEligible: z.boolean().optional(), phone: z.string().trim().max(40).nullable().optional(), email: z.string().trim().email().max(200).nullable().optional() })
  .strict();
export type SellerProfileBody = z.infer<typeof sellerProfileBody>;
