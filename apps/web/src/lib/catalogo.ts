import { cache } from "react";
import { z } from "zod";

import snapshot from "../generated/catalog-snapshot.json";

import { FLAG_OVERRIDE_COOKIE, applyFlagOverrides, flagOverridesAllowed } from "./flag-overrides";

/**
 * Everything the site reads from catalogo, validated (the service is the only source of prices, promotions, promise
 * flags and the equipment list). Phase 13: read from the snapshot taken at build time — no request reaches catalogo
 * at run time; a change in catalogo triggers a new build through the Workers Builds deploy hook.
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

/** Phase 13: the snapshot written by scripts/catalog-snapshot.mjs before `next build` (see the module README). */
type SnapshotKey = "plans" | "promotions" | "addons" | "services" | "products" | "flags";

function fromSnapshot<T>(key: SnapshotKey, schema: z.ZodType<T>, fallback: T, data: Record<string, unknown> = snapshot): T {
  const parsed = schema.safeParse(data[key]);
  if (parsed.success) return parsed.data;
  console.error(`[catalogo] snapshot ${key}: unexpected shape`, parsed.error.issues.slice(0, 3));
  return fallback;
}

/** When the snapshot was taken (null = empty snapshot: dev, tests, or a build with CATALOG_SNAPSHOT_OPTIONAL=1). */
export const snapshotGeneratedAt: string | null = (snapshot as { generatedAt?: string | null }).generatedAt ?? null;

/** Exported for the unit test: a drifted shape gives the fallback, never a broken page. */
export const readSnapshot = fromSnapshot;

export const getPlans = cache(() => Promise.resolve(fromSnapshot("plans", z.array(planSchema), [])));
export const getPromotions = cache(() => Promise.resolve(fromSnapshot("promotions", z.array(promotionSchema), [])));
export const getAddons = cache(() => Promise.resolve(fromSnapshot("addons", z.array(addonSchema), [])));
export const getServices = cache(() => Promise.resolve(fromSnapshot("services", z.array(serviceSchema), [])));
export const getProducts = cache(() => Promise.resolve(fromSnapshot("products", z.array(productSchema), [])));
export const getProduct = cache(async (slug: string) => (await getProducts()).find((p) => p.slug === slug) ?? null);

/** The golden rule: a promise block renders only when its flag is implemented. */
export const getFlags = cache(async (): Promise<Set<string>> => {
  const flags = fromSnapshot("flags", z.array(flagSchema), []);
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
