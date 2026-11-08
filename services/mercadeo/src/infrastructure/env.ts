import { type BaseEnv, baseEnvSchema } from "@vijor/service-kit";
import { z } from "zod";

/**
 * mercadeo environment (CONTRACT §15). `app.module.ts` merges it with `loadEnv({ ...mercadeoEnvShape })`.
 * Never logs a value: error messages name variables only.
 */

/** `.env.example` ships empty values (`MARKETING_ENABLED=`): an empty string means "not set". */
const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const int = (def: number, min: number, max: number) => z.preprocess(blank, z.coerce.number().int().min(min).max(max).default(def));

/** dev|test (or ENV_NAME unset, which the kit defaults to dev). */
export function isDevEnv(envName: string | undefined): boolean {
  const name = envName === undefined || envName.trim() === "" ? "dev" : envName;
  return name === "dev" || name === "test";
}

/**
 * A boolean whose empty value depends on the environment (like BILLING_ENABLED / REPORTS_ENABLED): a per-key shape
 * cannot see its sibling ENV_NAME, so the default reads the same `process.env` `loadEnv` parses.
 */
const envBool = (whenDev: boolean) =>
  z
    .preprocess((v) => blank(v) ?? String(isDevEnv(process.env["ENV_NAME"]) ? whenDev : !whenDev), z.enum(["true", "false"]))
    .transform((v) => v === "true");

export const mercadeoEnvShape = {
  /** D22: empty = true in dev/test, false in staging/prod (emergency stop). */
  MARKETING_ENABLED: envBool(true),
  /** D26 (M3): empty = false in dev/test, true in staging/prod (set true wherever notificaciones runs WhatsApp real). */
  MARKETING_WA_TEMPLATES_REQUIRED: envBool(false),
  MARKETING_SWEEP_MS: int(60_000, 1_000, 86_400_000),
  MARKETING_RATE_PER_TICK: int(30, 1, 1_000),
  MARKETING_PROMO_CAP_7D: int(1, 0, 100),
  MARKETING_PROMO_CAP_30D: int(4, 0, 1_000),
  /** D30: own-site hosts (a referrer from them is no touch; links to them get UTM). */
  MARKETING_SITE_HOSTS: z
    .preprocess((v) => blank(v) ?? "vijornetworks.com,www.vijornetworks.com,localhost:3100", z.string())
    .transform((v) =>
      v
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter((h) => h !== ""),
    ),
  PORTAL_URL: z.preprocess(blank, z.string().url().default("http://localhost:3102")),
};

export type MercadeoEnvExtra = z.infer<z.ZodObject<typeof mercadeoEnvShape>>;
export type MercadeoEnv = BaseEnv & MercadeoEnvExtra;

/** The whole schema (base + mercadeo), for tests and tools; the service itself goes through the kit's `loadEnv`. */
export const mercadeoEnvSchema = baseEnvSchema.extend(mercadeoEnvShape);
