import { type BillingEnv, validateBillingEnv } from "../env.js";
import { WebhookSignatureError } from "../payments/types.js";

import { RealPac } from "./real.pac.js";
import { SimulatedPac } from "./simulated.pac.js";
import type { ElectronicInvoiceProvider, FiscalDocument, PacOutcome, PacWebhookResult } from "./types.js";

export * from "./types.js";
export * from "./simulated.pac.js";
export * from "./real.pac.js";

/**
 * prod with BILLING_ENABLED=false and PAC_MODE=simulated (§17 M11): nothing is issued, and a document must never get
 * a simulated authorization there, so every submission is a technical error.
 */
export class DisabledPac implements ElectronicInvoiceProvider {
  readonly name = "desactivado";
  readonly simulated = false;

  issue(_doc: FiscalDocument): Promise<PacOutcome> {
    return Promise.resolve({ status: "error", message: "La facturación electrónica está desactivada en este ambiente" });
  }

  parseWebhook(_req: { method: "GET" | "POST"; headers: Record<string, string | undefined>; query: Record<string, string | undefined>; rawBody: Buffer }): PacWebhookResult {
    throw new WebhookSignatureError("facturación electrónica desactivada");
  }
}

/** The PAC adapter of this environment. Runs `validateBillingEnv` first (real mode needs its four variables). */
export function buildPac(env: BillingEnv, fetchImpl?: typeof fetch): ElectronicInvoiceProvider {
  validateBillingEnv(env);
  if (env.PAC_MODE === "simulated") return env.ENV_NAME === "prod" ? new DisabledPac() : new SimulatedPac(env.PAC_QUERY_URL);
  const { PAC_PROVIDER, PAC_API_URL, PAC_API_KEY, PAC_WEBHOOK_SECRET } = env;
  if (!PAC_PROVIDER || !PAC_API_URL || !PAC_API_KEY || !PAC_WEBHOOK_SECRET) throw new Error("PAC_MODE=real requires PAC_PROVIDER, PAC_API_URL and PAC_API_KEY");
  return new RealPac({ provider: PAC_PROVIDER, apiUrl: PAC_API_URL, apiKey: PAC_API_KEY, webhookSecret: PAC_WEBHOOK_SECRET }, fetchImpl);
}
