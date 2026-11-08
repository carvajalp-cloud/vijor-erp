import { type BaseEnv, baseEnvSchema, pdfEnvSchema, storageEnvSchema } from "@vijor/service-kit";
import { z } from "zod";

/**
 * reportes environment (CONTRACT §14). `app.module.ts` merges it with `loadEnv({ ...reportesEnvShape })`.
 * Never logs a value: error messages name variables only.
 */

/** `.env.example` ships empty values (`REPORTS_ENABLED=`): an empty string means "not set". */
const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const int = (def: number, min: number, max: number) => z.preprocess(blank, z.coerce.number().int().min(min).max(max).default(def));

/** Required text (§19 M10): the PDF footer never carries a literal phone number or RUC. */
const required = (name: string) => z.preprocess(blank, z.string({ required_error: `${name} is required` }).min(1));

/**
 * §19 M2 / D29: REPORTS_ENABLED empty = true in dev/test, false in staging/prod (like BILLING_ENABLED); an explicit
 * value wins. A per-key shape cannot see its sibling ENV_NAME, so the default reads the same `process.env` `loadEnv` parses.
 */
export function defaultReportsEnabled(envName: string | undefined): boolean {
  const name = envName === undefined || envName.trim() === "" ? "dev" : envName;
  return name === "dev" || name === "test";
}

export const reportesEnvShape = {
  ...pdfEnvSchema,
  // S3_ENDPOINT / S3_REGION / S3_ACCESS_KEY / S3_SECRET_KEY: the kit's names (storage.service.ts).
  ...storageEnvSchema,
  PORTAL_URL: z.preprocess(blank, z.string().url().default("http://localhost:3102")),
  ERP_URL: z.preprocess(blank, z.string().url().default("http://localhost:3101")),
  REPORTS_ENABLED: z
    .preprocess((v) => blank(v) ?? String(defaultReportsEnabled(process.env.ENV_NAME)), z.enum(["true", "false"]))
    .transform((v) => v === "true"),
  REPORT_SEND_HOUR: int(8, 0, 23),
  REPORTS_SWEEP_MS: int(300_000, 1_000, 86_400_000),
  REPORTS_MAX_PER_TICK: int(20, 1, 1_000),
  REPORT_MAX_ATTEMPTS: int(5, 1, 50),
  REPORT_LINK_DAYS: int(45, 1, 365),
  REPORT_FRESHNESS_WAIT_MIN: int(120, 0, 1_440),
  ACCESS_LOG_RETENTION_DAYS: int(730, 1, 3_650),
  VIJOR_WHATSAPP_DISPLAY: required("VIJOR_WHATSAPP_DISPLAY"),
  ISSUER_NAME: required("ISSUER_NAME"),
  ISSUER_RUC: required("ISSUER_RUC"),
  ISSUER_DV: required("ISSUER_DV"),
};

export type ReportesEnvExtra = z.infer<z.ZodObject<typeof reportesEnvShape>>;
export type ReportesEnv = BaseEnv & ReportesEnvExtra;

/** The whole schema (base + reportes), for tests and tools; the service itself goes through the kit's `loadEnv`. */
export const reportesEnvSchema = baseEnvSchema.extend(reportesEnvShape);

/** Simulators and `/dev/*` only run in these environments. */
export function isDevEnv(envName: string): boolean {
  return envName === "dev" || envName === "test";
}
