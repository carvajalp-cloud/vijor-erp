import { z } from "zod";

export const planCodeParam = z.string().regex(/^[a-z0-9_-]{2,40}$/);

export const upsertPlanBody = z
  .object({
    type: z.enum(["soporte", "internet"]),
    name: z.string().trim().min(1).max(80),
    price: z.string().regex(/^\d+\.\d{2}$/, "price must be a decimal string with 2 dp"),
    maxUsers: z.number().int().min(0).max(10_000),
    visitsIncluded: z.number().int().min(0).max(31),
    recommended: z.boolean().default(false),
    active: z.boolean().default(true),
    itbmsRate: z.string().regex(/^\d\.\d{2,4}$/).optional(),
    effectiveFrom: z.coerce.date().optional(),
    // A1 (D6): omitted = unchanged, null clears
    description: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type UpsertPlanBody = z.infer<typeof upsertPlanBody>;

// A1 (D4, D5): add-ons. No effectiveFrom: a new add-on price is in force from the moment it is saved (D1, B-7).
export const addonCodeParam = z.string().regex(/^[a-z0-9_]{2,40}$/);
export const upsertAddonBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    price: z.string().regex(/^\d+\.\d{2}$/, "price must be a decimal string with 2 dp"),
    billing: z.enum(["mensual", "unico"]),
    active: z.boolean().default(true),
    /** A2: cotizado = no list price (the stored price is the 0.00 placeholder). Omitted = keep the add-on's pricing. */
    pricing: z.enum(["lista", "cotizado"]).optional(),
  })
  .strict();
export type UpsertAddonBody = z.infer<typeof upsertAddonBody>;

export const flagKeyParam = z.string().regex(/^[a-z0-9_]{2,60}$/);
export const setFlagBody = z.object({ implemented: z.boolean() }).strict();

export const productSlugParam = z.string().regex(/^[a-z0-9-]{2,80}$/);
export const productCategoryQuery = z.enum(["computadoras", "redes", "camaras", "impresion", "accesorios", "otros"]).optional();
export const upsertProductBody = z
  .object({
    category: z.enum(["computadoras", "redes", "camaras", "impresion", "accesorios", "otros"]),
    name: z.string().trim().min(2).max(120),
    summary: z.string().trim().min(2).max(300),
    description: z.string().trim().max(5000).optional(),
    specs: z.record(z.string().max(300)).optional(),
    imageKey: z.string().trim().max(300).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    active: z.boolean().default(true),
  })
  .strict();
export type UpsertProductBody = z.infer<typeof upsertProductBody>;

// A4 (Phase 9, ADR-0018): 2027 services and carriers (admin only)
export const serviceCodeParam = z.string().regex(/^[a-z0-9_]{2,40}$/);
const money2 = z.string().regex(/^\d+\.\d{2}$/, "decimal string with 2 dp");
export const upsertServiceBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    summary: z.string().trim().min(1).max(300),
    unit: z.enum(["sede", "usuario", "local", "enlace", "unidad", "servidor"]),
    chargeType: z.enum(["nrc", "mrc"]),
    pricing: z.enum(["lista", "costo_mas_margen"]).default("lista"),
    price: money2,
    internalCost: money2,
    minQty: z.number().int().min(1).max(10_000).default(1),
    params: z.record(z.string().regex(/^\d+(\.\d{1,4})?$/)).default({}),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
    active: z.boolean().default(true),
  })
  .strict();
export type UpsertServiceBody = z.infer<typeof upsertServiceBody>;

export const carrierCodeParam = z.string().regex(/^[a-z0-9_]{2,40}$/);
export const upsertCarrierBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    resaleAgreementInForce: z.boolean(),
    agreementRef: z.string().trim().max(120).nullable().default(null),
    expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
    active: z.boolean().default(true),
  })
  .strict();
export type UpsertCarrierBody = z.infer<typeof upsertCarrierBody>;