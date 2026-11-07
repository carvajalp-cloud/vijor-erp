import type { BillingEnv } from "../env.js";

import { RealGatewayBase, type RealGatewayConfig, jsonOrText } from "./real-gateway.base.js";
import { WebhookSignatureError, type WebhookRequest } from "./types.js";
import { verifyHeaderHmac } from "./webhook-signature.js";

/** Signature header of the ACH bank's webhooks (confirmed with the bank in the credentials phase). */
export const ACH_SIGNATURE_HEADER = "x-signature";

/**
 * ACH debit mandate with the bank (ACH Panamá). A *pull* gateway: results usually arrive later (`pendiente`, then a
 * webhook or `getStatus` after PENDING_TIMEOUT_HOURS_ACH, §17 H3). Webhooks: POST with `x-signature` = HMAC-SHA256
 * of the raw body with ACH_WEBHOOK_SECRET.
 */
export class AchGateway extends RealGatewayBase {
  readonly name = "ach" as const;
  readonly mode = "pull" as const;

  static fromEnv(env: Partial<BillingEnv>, fetchImpl?: typeof fetch): AchGateway | undefined {
    const { ACH_PROVIDER, ACH_API_URL, ACH_API_KEY, ACH_WEBHOOK_SECRET } = env;
    if (!ACH_PROVIDER || !ACH_API_URL || !ACH_API_KEY || !ACH_WEBHOOK_SECRET) return undefined;
    const config: RealGatewayConfig = { provider: ACH_PROVIDER, apiUrl: ACH_API_URL, apiKey: ACH_API_KEY, webhookSecret: ACH_WEBHOOK_SECRET };
    return new AchGateway(config, fetchImpl);
  }

  verifyWebhook(req: WebhookRequest): unknown {
    if (req.method !== "POST") throw new WebhookSignatureError("este medio notifica por POST");
    verifyHeaderHmac({ secret: this.config.webhookSecret, rawBody: req.rawBody, headers: req.headers, header: ACH_SIGNATURE_HEADER });
    return jsonOrText(req.rawBody);
  }
}
