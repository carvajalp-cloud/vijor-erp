import { z } from "zod";

const attribution = z
  .object({
    source: z.string().max(200).optional(),
    medium: z.string().max(200).optional(),
    campaign: z.string().max(200).optional(),
    content: z.string().max(200).optional(),
    term: z.string().max(200).optional(),
    referrer: z.string().max(500).optional(),
    landingPath: z.string().max(500).optional(),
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
