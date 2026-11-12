import { type BaseEnv, optionalString, optionalUrl } from "@vijor/service-kit";
import { z } from "zod";

/** integraciones variables (CONTRACT §11), spread into `loadEnv` in app.module.ts. Every key has a dev default. */
export const DEFAULT_WEBHOOK_SECRET = "change-me-netops-webhook-secret-dev-only";

export const integracionesEnvSchema = {
  NETOPS_MODE: z.enum(["simulated", "real"]).default("simulated"),
  NETOPS_API_URL: optionalUrl(),
  NETOPS_API_TOKEN: optionalString(),
  NETOPS_WEBHOOK_SECRET: z.string().min(32).default(DEFAULT_WEBHOOK_SECRET),
  NETOPS_WEBHOOK_TOLERANCE_SEC: z.coerce.number().int().min(30).max(3600).default(300),
  NETOPS_PUSH_INTERVAL_SEC: z.coerce.number().int().min(10).default(30),
  NETOPS_CONTROLS_POLL_MIN: z.coerce.number().int().min(1).default(15),
  NETOPS_CONTROLS_STALE_HOURS: z.coerce.number().int().min(1).default(24),
  NETOPS_DELIVERY_RETRY_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  NETOPS_HTTP_TIMEOUT_MS: z.coerce.number().int().min(500).max(120_000).default(10_000),
  NETOPS_RECOMPUTE_INTERVAL_MIN: z.coerce.number().int().min(5).default(60),
};

export type IntegracionesEnv = BaseEnv & z.infer<z.ZodObject<typeof integracionesEnvSchema>>;

/**
 * Boot guards (CONTRACT §11, D15): returns the first problem or null. Messages name variables only, never values.
 * Prod with `NETOPS_MODE=simulated` is allowed (integraciones runs everywhere from its first deploy) with a warning.
 */
export function integracionesEnvProblem(env: IntegracionesEnv): string | null {
  if (env.NETOPS_MODE === "real" && (!env.NETOPS_API_URL || !env.NETOPS_API_TOKEN)) {
    return "NETOPS_MODE=real requires NETOPS_API_URL and NETOPS_API_TOKEN";
  }
  const strict = env.NETOPS_MODE === "real" || env.ENV_NAME === "staging" || env.ENV_NAME === "prod";
  if (strict && env.NETOPS_WEBHOOK_SECRET.startsWith("change-me")) {
    return "NETOPS_WEBHOOK_SECRET must be changed when NETOPS_MODE=real or ENV_NAME is staging/prod";
  }
  return null;
}

export function integracionesEnvWarnings(env: IntegracionesEnv): string[] {
  const out: string[] = [];
  if (env.NETOPS_MODE === "simulated" && (env.ENV_NAME === "staging" || env.ENV_NAME === "prod")) {
    out.push("NETOPS_MODE=simulated outside dev/test: nothing is sent to Vijor NetOps and every NetOps-backed flag lock stays closed");
  }
  return out;
}

export function assertIntegracionesEnv(env: IntegracionesEnv): void {
  const problem = integracionesEnvProblem(env);
  if (problem) throw new Error(problem);
}

/** A secret worth the name: not the dev default and at least 32 characters (GET /status `webhookSecretStrong`). */
export function webhookSecretStrong(env: Pick<IntegracionesEnv, "NETOPS_WEBHOOK_SECRET">): boolean {
  return !env.NETOPS_WEBHOOK_SECRET.startsWith("change-me") && env.NETOPS_WEBHOOK_SECRET.length >= 32;
}

/** `/dev/netops/*` answers only with ENV_NAME dev|test and NETOPS_MODE=simulated (D15). */
export function devToolsEnabled(env: Pick<IntegracionesEnv, "ENV_NAME" | "NETOPS_MODE">): boolean {
  return (env.ENV_NAME === "dev" || env.ENV_NAME === "test") && env.NETOPS_MODE === "simulated";
}
