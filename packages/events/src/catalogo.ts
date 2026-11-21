import { z } from "zod";

import { defineEvent, moneySchema } from "./envelope.js";

export const planTypeSchema = z.enum(["soporte", "internet"]);

export const PlanActualizado = defineEvent({
  type: "catalogo.plan.actualizado",
  version: 1,
  description: "A plan or its current price was saved. Consumers refresh their read model; the web revalidates.",
  payload: z.object({
    planCode: z.string().min(1),
    type: planTypeSchema,
    name: z.string().min(1),
    price: moneySchema,
    maxUsers: z.number().int().nonnegative(),
    visitsIncluded: z.number().int().nonnegative(),
    recommended: z.boolean(),
    active: z.boolean(),
    itbmsRate: z.string().regex(/^\d\.\d{2,4}$/),
    effectiveFrom: z.string().datetime({ offset: true }),
  }),
});

export const addonBillingSchema = z.enum(["mensual", "unico"]);
/** A2: `cotizado` = no list price, sales enters it per quote (enlace_reventa); its event price is 0.00 and means nothing. */
export const addonPricingSchema = z.enum(["lista", "cotizado"]);

export const AddonActualizado = defineEvent({
  type: "catalogo.addon.actualizado",
  version: 1,
  description:
    "An add-on (usuario_adicional, visita_adicional, …) or its price was saved. A1: billing and effectiveFrom are optional. A2: pricing is optional (absent = lista).",
  payload: z.object({
    addonCode: z.string().min(1),
    name: z.string().min(1),
    price: moneySchema,
    active: z.boolean(),
    // A1, optional (v1 kept); absent billing = "mensual"
    billing: addonBillingSchema.optional(),
    effectiveFrom: z.string().datetime({ offset: true }).optional(),
    // A2, optional (v1 kept)
    pricing: addonPricingSchema.optional(),
  }),
});

export const PromocionActualizada = defineEvent({
  type: "catalogo.promocion.actualizada",
  version: 1,
  description: "A promotion was saved or its counter moved.",
  payload: z.object({
    promoCode: z.string().min(1),
    kind: z.enum(["instalacion_gratis"]),
    cap: z.number().int().positive(),
    used: z.number().int().nonnegative(),
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }).nullable(),
    active: z.boolean(),
    fallbackPrice: moneySchema,
  }),
});

export const PromocionAgotada = defineEvent({
  type: "catalogo.promocion.agotada",
  version: 1,
  description: "used >= cap or endsAt passed — the site must show the fallback price.",
  payload: z.object({
    promoCode: z.string().min(1),
    exhaustedAt: z.string().datetime({ offset: true }),
    fallbackPrice: moneySchema,
  }),
});

export const ReglaDescuentoActualizada = defineEvent({
  type: "catalogo.regla_descuento.actualizada",
  version: 1,
  description: "A discount rule (combo_internet, sla_credit, …) was saved.",
  payload: z.object({
    ruleCode: z.string().min(1),
    kind: z.enum(["combo_internet", "sla_credit"]),
    percent: z.string().regex(/^\d+(\.\d{1,2})?$/),
    capPercent: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(),
    conditions: z.record(z.unknown()),
    active: z.boolean(),
  }),
});

export const FlagCambiado = defineEvent({
  type: "catalogo.flag.cambiado",
  version: 1,
  description: "A content flag toggled: the public site shows a promise only when implemented = true.",
  payload: z.object({
    flagKey: z.string().min(1),
    module: z.string().min(1),
    implemented: z.boolean(),
  }),
});

export const ProductoActualizado = defineEvent({
  type: "catalogo.producto.actualizado",
  version: 1,
  description: "An equipment catalogue item (no public price) was saved; the web revalidates /catalogo.",
  payload: z.object({
    slug: z.string().min(1),
    category: z.string().min(1),
    name: z.string().min(1),
    active: z.boolean(),
  }),
});

export const catalogoEvents = {
  PlanActualizado,
  AddonActualizado,
  PromocionActualizada,
  PromocionAgotada,
  ReglaDescuentoActualizada,
  FlagCambiado,
  ProductoActualizado,
} as const;
