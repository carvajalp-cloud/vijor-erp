import type { BillingEnv } from "../env.js";

import { RealGatewayBase, type RealGatewayConfig, jsonOrText } from "./real-gateway.base.js";
import { WebhookSignatureError, type WebhookRequest } from "./types.js";
import { verifyHeaderHmac } from "./webhook-signature.js";

/** Signature header of the card processor's webhooks (provider-specific name confirmed in the credentials phase). */
export const CARD_SIGNATURE_HEADER = "x-signature";

/**
 * Card processor (hosted fields / redirect of the provider: card data never touches our servers, SAQ-A, P14).
 * A *pull* gateway: the stored token is charged by us. Webhooks: POST with `x-signature` = HMAC-SHA256 of the raw
 * body with CARD_WEBHOOK_SECRET.
 */
export class CardGateway extends RealGatewayBase {
  readonly name = "tarjeta" as const;
  readonly mode = "pull" as const;

  static fromEnv(env: Partial<BillingEnv>, fetchImpl?: typeof fetch): CardGateway | undefined {
    const { CARD_PROVIDER, CARD_API_URL, CARD_API_KEY, CARD_WEBHOOK_SECRET } = env;
    if (!CARD_PROVIDER || !CARD_API_URL || !CARD_API_KEY || !CARD_WEBHOOK_SECRET) return undefined;
    const config: RealGatewayConfig = { provider: CARD_PROVIDER, apiUrl: CARD_API_URL, apiKey: CARD_API_KEY, webhookSecret: CARD_WEBHOOK_SECRET };
    return new CardGateway(config, fetchImpl);
  }

  verifyWebhook(req: WebhookRequest): unknown {
    if (req.method !== "POST") throw new WebhookSignatureError("este medio notifica por POST");
    verifyHeaderHmac({ secret: this.config.webhookSecret, rawBody: req.rawBody, headers: req.headers, header: CARD_SIGNATURE_HEADER });
    return jsonOrText(req.rawBody);
  }
}
