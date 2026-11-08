import { optionalString } from "@vijor/service-kit";
import { z } from "zod";

/**
 * Microsoft Graph variables of clientes (CONTRACT §14). clientes merges `graphEnvSchema.shape` into its `loadEnv`
 * shape in `app.module.ts` (§19 M6). Credentials only from env, never in the repository; never logged.
 */
export const graphEnvSchema = z.object({
  /** `simulated` (default) = the `m365_sim_directory` table, only in dev/test; elsewhere Graph is unavailable (503). */
  GRAPH_MODE: z.enum(["real", "simulated"]).default("simulated"),
  GRAPH_CLIENT_ID: optionalString(),
  GRAPH_CLIENT_SECRET: optionalString(),
  GRAPH_AUTHORITY: z.string().url().default("https://login.microsoftonline.com"),
  GRAPH_API_URL: z.string().url().default("https://graph.microsoft.com/v1.0"),
  /** Per Graph call (token included), §19 B5. */
  GRAPH_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  /** Licences of the single simulated SKU per tenant. */
  M365_SIM_LICENCES: z.coerce.number().int().min(0).default(25),
});

export type GraphEnv = z.infer<typeof graphEnvSchema>;

/** Boot check: real mode needs the app registration's id and secret (the message never contains a value). */
export function validateGraphEnv(env: GraphEnv): void {
  if (env.GRAPH_MODE === "real" && (!env.GRAPH_CLIENT_ID || !env.GRAPH_CLIENT_SECRET)) {
    throw new Error("GRAPH_MODE=real requires GRAPH_CLIENT_ID and GRAPH_CLIENT_SECRET");
  }
}
