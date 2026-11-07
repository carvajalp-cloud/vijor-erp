import { type BaseEnv, optionalString, optionalUrl } from "@vijor/service-kit";
import { z } from "zod";

import { parseTarget } from "../domain/link.js";

/** monitoreo variables (CONTRACT §4.6), spread into `loadEnv` in app.module.ts. Every key has a dev default. */
export const monitoreoEnvSchema = {
  RMM_MODE: z.enum(["real", "simulated"]).default("simulated"),
  RMM_BASE_URL: optionalUrl(),
  RMM_API_KEY: optionalString(),
  RMM_WEBHOOK_SECRET: z.string().min(24).default("change-me-rmm-webhook-secret"),
  RMM_BACKUP_MAX_AGE_HOURS: z.coerce.number().int().positive().default(36),
  LINK_PROBE_INTERVAL_SEC: z.coerce.number().int().min(30).default(60),
  LINK_FAILURE_THRESHOLD: z.coerce.number().int().min(1).default(3),
  LINK_RECOVERY_THRESHOLD: z.coerce.number().int().min(1).default(2),
  LINK_PROBE_TIMEOUT_MS: z.coerce.number().int().min(500).default(5000),
  LINK_FLAP_WINDOW_MIN: z.coerce.number().int().min(0).default(30),
  LINK_CONTROL_TARGET: z.string().url().default("https://dns.google"),
  LINK_CONTROL_BLIND_RUNS: z.coerce.number().int().min(1).default(5),
  DEVICE_ACTIVE_DAYS: z.coerce.number().int().positive().default(30),
  /** A1 (D30): an outage strictly longer than this (minutes) asks the carrier for the prorated credit at recovery. */
  LINK_CREDIT_CLAIM_MIN_DOWNTIME_MIN: z.coerce.number().int().min(1).max(10_080).default(360),
};

export type MonitoreoEnv = BaseEnv & z.infer<z.ZodObject<typeof monitoreoEnvSchema>>;

/**
 * Boot guards of CONTRACT §4.6, evaluated after `loadEnv`; returns the first problem or null. The messages
 * name variables only, never values.
 */
export function monitoreoEnvProblem(env: MonitoreoEnv): string | null {
  if (env.RMM_MODE === "simulated" && env.ENV_NAME === "prod")
    return "RMM_MODE=simulated is not allowed in prod";
  if (env.RMM_MODE === "real" && (!env.RMM_BASE_URL || !env.RMM_API_KEY)) {
    return "RMM_MODE=real requires RMM_BASE_URL and RMM_API_KEY";
  }
  const strictSecret = env.RMM_MODE === "real" || env.ENV_NAME === "staging" || env.ENV_NAME === "prod";
  if (strictSecret && env.RMM_WEBHOOK_SECRET.startsWith("change-me")) {
    return "RMM_WEBHOOK_SECRET must be changed when RMM_MODE=real or ENV_NAME is staging/prod";
  }
  if (!parseTarget(env.LINK_CONTROL_TARGET, "http").ok) return "LINK_CONTROL_TARGET must be an http(s) URL";
  return null;
}

export function assertMonitoreoEnv(env: MonitoreoEnv): void {
  const problem = monitoreoEnvProblem(env);
  if (problem) throw new Error(problem);
}
