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
  })
  .strict();
export type UpsertPlanBody = z.infer<typeof upsertPlanBody>;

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
