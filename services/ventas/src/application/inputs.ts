import { ITEM_DESCRIPTION_MAX, ITEM_KINDS, MAX_ITEMS } from "@vijor/events";
import { z } from "zod";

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
    stage: z.enum(["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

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
  })
  .strict()
  .refine((b) => !!b.email || !!b.phone, { message: "phone or email is required", path: ["phone"] });
export type ManualLeadBody = z.infer<typeof manualLeadBody>;

export const updateLeadBody = z
  .object({
    stage: z.enum(["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido"]).optional(),
    ownerId: z.string().max(120).nullable().optional(),
    lostReason: z.string().trim().max(500).optional(),
    company: z.string().trim().max(160).optional(),
    contactName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().max(40).optional(),
    email: z.string().trim().toLowerCase().max(160).optional(),
  })
  .strict();
export type UpdateLeadBody = z.infer<typeof updateLeadBody>;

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
