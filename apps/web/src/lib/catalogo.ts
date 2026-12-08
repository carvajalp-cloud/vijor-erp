import { cache } from "react";
import { z } from "zod";

import { serverEnv } from "./env";
import { FLAG_OVERRIDE_COOKIE, applyFlagOverrides, flagOverridesAllowed } from "./flag-overrides";

/**
 * Everything the site reads from catalogo, validated at runtime (the service is
 * the only source of prices, promotions, promise flags and the equipment list).
 * Fetches are cached per request (React cache) and revalidated by ISR.
 */
const planSchema = z.object({
  code: z.string(),
  type: z.enum(["soporte", "internet"]),
  name: z.string(),
  price: z.string().nullable(),
  currency: z.literal("USD"),
  maxUsers: z.number(),
  visitsIncluded: z.number(),
  recommended: z.boolean(),
  active: z.boolean(),
  itbmsRate: z.string(),
});
export type Plan = z.infer<typeof planSchema>;

const promotionSchema = z.object({
  code: z.string(),
  kind: z.string(),
  cap: z.number(),
  used: z.number(),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
  active: z.boolean(),
  fallbackPrice: z.string(),
});
export type Promotion = z.infer<typeof promotionSchema>;

/** A1: add-ons with their current price (versioned in catalogo); `billing` "unico" = a one-time charge. */
const addonSchema = z.object({
  code: z.string(),
  name: z.string(),
  price: z.string().nullable(),
  currency: z.literal("USD"),
  billing: z.enum(["mensual", "unico"]),
  active: z.boolean(),
});
export type Addon = z.infer<typeof addonSchema>;

/** A4 (Phase 9): the 2027 services, public view of `GET /services` (never the internal cost). null price = cost + margin. */
const serviceSchema = z.object({
  code: z.string(),
  name: z.string(),
  unit: z.string(),
  chargeType: z.enum(["nrc", "mrc"]),
  pricing: z.string(),
  price: z.string().nullable(),
  itbmsRate: z.string(),
  active: z.boolean(),
});
export type Service = z.infer<typeof serviceSchema>;

const flagSchema = z.object({ key: z.string(), module: z.string(), implemented: z.boolean() });

const productSchema = z.object({
  slug: z.string(),
  category: z.enum(["computadoras", "redes", "camaras", "impresion", "accesorios", "otros"]),
  name: z.string(),
  summary: z.string(),
  description: z.string().nullable(),
  specs: z.record(z.string()).default({}),
  imageKey: z.string().nullable(),
  active: z.boolean(),
});
export type Product = z.infer<typeof productSchema>;

async function read<T>(path: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  try {
    const res = await fetch(`${serverEnv.catalogoUrl}/api/v1${path}`, { next: { revalidate: serverEnv.revalidateSeconds, tags: ["catalogo"] } });
    if (!res.ok) return fallback;
    return schema.parse(await res.json());
  } catch (err) {
    console.error(`[catalogo] ${path}:`, err instanceof Error ? err.message : err);
    return fallback;
  }
}

export const getPlans = cache(() => read("/plans", z.array(planSchema), []));
export const getPromotions = cache(() => read("/promotions", z.array(promotionSchema), []));
export const getAddons = cache(() => read("/addons", z.array(addonSchema), []));
export const getServices = cache(() => read("/services", z.array(serviceSchema), []));
export const getProducts = cache(() => read("/products", z.array(productSchema), []));
export const getProduct = cache((slug: string) => read(`/products/${slug}`, productSchema.nullable(), null));

/** The golden rule: a promise block renders only when its flag is implemented. */
export const getFlags = cache(async (): Promise<Set<string>> => {
  const flags = await read("/flags", z.array(flagSchema), []);
  const on = new Set(flags.filter((f) => f.implemented).map((f) => f.key));
  if (!flagOverridesAllowed()) return on;
  // dev|test only (e2e): a cookie switches flags for one browser; production never reads it and stays static
  const { cookies } = await import("next/headers");
  return applyFlagOverrides(on, (await cookies()).get(FLAG_OVERRIDE_COOKIE)?.value);
});

/** Pure pricing helpers mirrored from catalogo/domain (the service remains the source; these only present its values). */
export function promotionAvailable(p: Promotion, at = new Date()): boolean {
  if (!p.active) return false;
  if (new Date(p.startsAt) > at) return false;
  if (p.endsAt && new Date(p.endsAt) <= at) return false;
  return p.used < p.cap;
}

export function supportPlans(plans: Plan[]): Plan[] {
  return plans.filter((p) => p.type === "soporte" && p.price !== null);
}

export function internetPlan(plans: Plan[]): Plan | undefined {
  return plans.find((p) => p.type === "internet" && p.price !== null);
}

/** The current price of an active add-on, or null (unknown, inactive or without a price: the line is not shown). */
export function addonPrice(addons: Addon[], code: string): string | null {
  return addons.find((a) => a.code === code && a.active)?.price ?? null;
}

/** Pure helper kept in format.ts (unit-tested without React); re-exported here as the contract names it. */
export { ratePercent } from "./format";
