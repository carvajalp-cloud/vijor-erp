import { type BaseEnv, baseEnvSchema, optionalString, pdfEnvSchema, storageEnvSchema } from "@vijor/service-kit";
import { Decimal } from "decimal.js";
import { z } from "zod";

/**
 * facturacion environment (CONTRACT §12). `app.module.ts` merges it with `loadEnv({ ...facturacionEnvShape })`;
 * the boot then calls `validateBillingEnv(env)` (the prod refusals and the real-mode checks, P20 / §17 M11).
 * Never logs a value: error messages name variables only.
 */

/** `.env.example` ships empty values (`PAC_PROVIDER=`): an empty string means "not set". */
const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const bool = (fallback: boolean) =>
  z.preprocess((v) => blank(v) ?? String(fallback), z.enum(["true", "false"])).transform((v) => v === "true");

const int = (def: number, min: number, max: number) => z.preprocess(blank, z.coerce.number().int().min(min).max(max).default(def));

/** A non-negative decimal with at most 2 dp, normalized to a 2-dp string ("3.5" → "3.50"). */
const decimal2 = (def: string) =>
  z
    .preprocess(blank, z.string().regex(/^\d{1,7}(\.\d{1,2})?$/, "a decimal with up to 2 decimals").default(def))
    .transform((v) => new Decimal(v).toFixed(2));

const mode = z.preprocess(blank, z.enum(["simulated", "real"]).default("simulated"));

/**
 * §17 M11: the code default of BILLING_ENABLED is true in dev/test and false in staging/prod. A per-key shape cannot
 * see its sibling ENV_NAME, so the default reads the same `process.env` that `loadEnv` parses (ENV_NAME defaults to dev).
 */
export function defaultBillingEnabled(envName: string | undefined): boolean {
  const name = envName === undefined || envName.trim() === "" ? "dev" : envName;
  return name === "dev" || name === "test";
}

export const facturacionEnvShape = {
  PUBLIC_SITE_URL: z.preprocess(blank, z.string().url().default("http://localhost:3100")),
  ERP_URL: z.preprocess(blank, z.string().url().default("http://localhost:3101")),
  ...pdfEnvSchema,
  // S3_ENDPOINT / S3_REGION / S3_ACCESS_KEY / S3_SECRET_KEY: the kit's own names (storage.service.ts), never redefined.
  ...storageEnvSchema,

  BILLING_ENABLED: z
    .preprocess((v) => blank(v) ?? String(defaultBillingEnabled(process.env.ENV_NAME)), z.enum(["true", "false"]))
    .transform((v) => v === "true"),
  /** Plan B (Pablo 16-12): a contract with an installation is billed from the signed acta (por_instalar until then). */
  BILLING_FROM_ACTA: z
    .preprocess((v) => blank(v) ?? "false", z.enum(["true", "false"]))
    .transform((v) => v === "true"),
  PAYMENTS_MODE: mode,
  PAC_MODE: mode,

  PAC_PROVIDER: optionalString(),
  PAC_API_URL: z.preprocess(blank, z.string().url().optional()),
  PAC_API_KEY: optionalString(),
  PAC_WEBHOOK_SECRET: optionalString(),
  PAC_QUERY_URL: z.preprocess(blank, z.string().url().default("https://dgi-fep.mef.gob.pa/Consultas/FacturasPorCUFE")),
  ISSUER_RUC: z.preprocess(blank, z.string().min(1).default("155586305-2-2014")),
  ISSUER_DV: z.preprocess(blank, z.string().min(1).default("26")),
  ISSUER_NAME: z.preprocess(blank, z.string().min(1).default("Vijor Networks, S.A.")),
  ISSUER_ADDRESS: z.preprocess(blank, z.string().min(1).default("San Francisco, Ciudad de Panamá")),
  PAC_BRANCH: z.preprocess(blank, z.string().regex(/^\d{4}$/, "4 digits").default("0000")),
  PAC_POINT_OF_SALE: z.preprocess(blank, z.string().regex(/^\d{3}$/, "3 digits").default("001")),

  YAPPY_API_URL: z.preprocess(blank, z.string().url().optional()),
  YAPPY_MERCHANT_ID: optionalString(),
  YAPPY_SECRET_KEY: optionalString(),
  YAPPY_WEBHOOK_SECRET: optionalString(),
  CARD_PROVIDER: optionalString(),
  CARD_API_URL: z.preprocess(blank, z.string().url().optional()),
  CARD_API_KEY: optionalString(),
  CARD_WEBHOOK_SECRET: optionalString(),
  ACH_PROVIDER: optionalString(),
  ACH_API_URL: z.preprocess(blank, z.string().url().optional()),
  ACH_API_KEY: optionalString(),
  ACH_WEBHOOK_SECRET: optionalString(),

  BILLING_SWEEP_MS: int(300_000, 1_000, 86_400_000),
  BILLING_ISSUE_HOUR: int(7, 0, 23),
  BILLING_DUE_DAYS: int(5, 0, 90),
  /** P6: code default false; the dev/test `.env` sets true until the real RMM is verified. */
  BILLING_COUNTED_USERS: bool(false),
  DUNNING_SUSPEND_DAY: int(18, 1, 90),
  SUSPEND_NOTICE_MIN_HOURS: int(48, 0, 720),
  PAYMENT_LINK_DAYS: int(30, 1, 365),
  PENDING_TIMEOUT_HOURS_ACH: int(72, 1, 720),
  PENDING_TIMEOUT_HOURS_YAPPY: int(24, 1, 720),

  // P21: fees are estimated and recorded, never charged to the customer.
  CARD_FEE_PERCENT: decimal2("3.50"),
  CARD_FEE_FIXED: decimal2("0.50"),
  CARD_ITBMS_WITHHOLDING: decimal2("0.50"),
  YAPPY_FEE_PERCENT: decimal2("1.00"),
  YAPPY_FEE_MIN: decimal2("0.02"),
  YAPPY_FEE_CAP: decimal2("10.70"),
  ACH_FEE_FIXED: decimal2("0.00"),
};

export type FacturacionEnvExtra = z.infer<z.ZodObject<typeof facturacionEnvShape>>;
export type BillingEnv = BaseEnv & FacturacionEnvExtra;

/** The whole schema (base + facturacion), for tests and tools; the service itself goes through the kit's `loadEnv`. */
export const billingEnvSchema = baseEnvSchema.extend(facturacionEnvShape);

/** Gateway → the variables that must all be set for the real adapter to be offered (§6.1). */
export const GATEWAY_ENV_KEYS = {
  yappy: ["YAPPY_API_URL", "YAPPY_MERCHANT_ID", "YAPPY_SECRET_KEY", "YAPPY_WEBHOOK_SECRET"],
  tarjeta: ["CARD_PROVIDER", "CARD_API_URL", "CARD_API_KEY", "CARD_WEBHOOK_SECRET"],
  ach: ["ACH_PROVIDER", "ACH_API_URL", "ACH_API_KEY", "ACH_WEBHOOK_SECRET"],
} as const satisfies Record<"yappy" | "tarjeta" | "ach", readonly (keyof FacturacionEnvExtra)[]>;

type GatewayKey = keyof typeof GATEWAY_ENV_KEYS;
const GATEWAY_ORDER: readonly GatewayKey[] = ["tarjeta", "ach", "yappy"];

function missingKeys(env: Partial<FacturacionEnvExtra>, gateway: GatewayKey): string[] {
  return GATEWAY_ENV_KEYS[gateway].filter((k) => {
    const v = env[k];
    return v === undefined || v === "";
  });
}

/** Real gateways whose variables are all set, in the order tarjeta, ach, yappy. */
export function configuredGateways(env: Partial<FacturacionEnvExtra>): GatewayKey[] {
  return GATEWAY_ORDER.filter((g) => missingKeys(env, g).length === 0);
}

export const PAC_REQUIRED_KEYS = ["PAC_PROVIDER", "PAC_API_URL", "PAC_API_KEY"] as const;

/**
 * Boot checks (P20, §17 M11, §6.1, §6.2). Throws with a message naming variables only:
 * - prod + BILLING_ENABLED=true + a simulated mode → refused (prod with BILLING_ENABLED=false boots in any mode);
 * - PAYMENTS_MODE=real: a gateway with only some of its variables is a mistake; none configured → refused;
 * - PAC_MODE=real: PAC_PROVIDER, PAC_API_URL, PAC_API_KEY and PAC_WEBHOOK_SECRET are required.
 */
export function validateBillingEnv(env: Pick<BillingEnv, "ENV_NAME" | "BILLING_ENABLED" | "PAYMENTS_MODE" | "PAC_MODE"> & Partial<FacturacionEnvExtra>): void {
  if (env.ENV_NAME === "prod" && env.BILLING_ENABLED) {
    if (env.PAYMENTS_MODE === "simulated") throw new Error("PAYMENTS_MODE=simulated is not allowed in prod");
    if (env.PAC_MODE === "simulated") throw new Error("PAC_MODE=simulated is not allowed in prod");
  }
  if (env.PAYMENTS_MODE === "real") {
    for (const g of GATEWAY_ORDER) {
      const missing = missingKeys(env, g);
      if (missing.length > 0 && missing.length < GATEWAY_ENV_KEYS[g].length) {
        throw new Error(`PAYMENTS_MODE=real: the ${g} gateway is incomplete (missing ${missing.join(", ")})`);
      }
    }
    if (configuredGateways(env).length === 0) throw new Error("PAYMENTS_MODE=real requires at least one configured gateway");
  }
  if (env.PAC_MODE === "real") {
    if (PAC_REQUIRED_KEYS.some((k) => !env[k])) throw new Error("PAC_MODE=real requires PAC_PROVIDER, PAC_API_URL and PAC_API_KEY");
    if (!env.PAC_WEBHOOK_SECRET) throw new Error("PAC_MODE=real requires PAC_WEBHOOK_SECRET");
  }
}

/** Simulators (dev endpoints, simulated adapters) only run in these environments (SERVER-PROTOCOL §7). */
export function isDevEnv(envName: string): boolean {
  return envName === "dev" || envName === "test";
}
