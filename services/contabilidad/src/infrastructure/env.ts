import { type BaseEnv, baseEnvSchema } from "@vijor/service-kit";
import { z } from "zod";

/**
 * contabilidad environment (CONTRACT §15). `app.module.ts` merges it with `loadEnv({ ...contabilidadEnvShape })`.
 * Never logs a value: error messages name variables only.
 */

/** `.env.example` ships empty values: an empty string means "not set". */
const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const int = (def: number, min: number, max: number) => z.preprocess(blank, z.coerce.number().int().min(min).max(max).default(def));

export const contabilidadEnvShape = {
  /** ITBMS rate used only by the informative mismatch check (D14); entries copy event amounts. */
  ITBMS_RATE: z.preprocess(blank, z.string().regex(/^0(\.\d{1,4})?$/, "ITBMS_RATE must be a decimal like 0.07").default("0.07")),
  /** Mismatch check only for documents dated on/after this Panamá date (minor 9). */
  ITBMS_RATE_SINCE: z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "ITBMS_RATE_SINCE must be YYYY-MM-DD").default("2000-01-01")),
  ACCOUNTING_RETRY_MS: int(60_000, 1_000, 86_400_000),
  ACCOUNTING_ALERT_DELAY_MS: int(600_000, 0, 86_400_000),
  ERP_URL: z.preprocess(blank, z.string().url().default("http://localhost:3101")),
};

export type ContabilidadEnvExtra = z.infer<z.ZodObject<typeof contabilidadEnvShape>>;
export type ContabilidadEnv = BaseEnv & ContabilidadEnvExtra;

/** The whole schema (base + contabilidad), for tests and tools; the service itself goes through the kit's `loadEnv`. */
export const contabilidadEnvSchema = baseEnvSchema.extend(contabilidadEnvShape);

/** Simulators, the dev close `at` and `/dev/*` only run in these environments. */
export function isDevEnv(envName: string): boolean {
  return envName === "dev" || envName === "test";
}
