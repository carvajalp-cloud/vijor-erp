import type { BillingEnv } from "../env.js";

import { RealGatewayBase, type RealGatewayConfig } from "./real-gateway.base.js";
import { type ChargeInput, type ChargeOutcome, GatewayUnsupportedError, type SessionStart, type StartSetupInput, WebhookSignatureError, type WebhookRequest } from "./types.js";
import { verifyYappyQuery } from "./webhook-signature.js";

/**
 * Yappy Comercial, Botón de Pago (Banco General). A *page* gateway (§17 B4): the customer starts every payment, so it
 * is never a method on file and `charge` / `startSetup` reject. Notifications arrive as a GET with a query hash
 * (orderId, status, domain, hash), verified with YAPPY_WEBHOOK_SECRET in constant time (§17 M14); the exact field
 * list and key derivation are confirmed against Banco General's documentation in the credentials phase.
 */
export class YappyGateway extends RealGatewayBase {
  readonly name = "yappy" as const;
  readonly mode = "page" as const;

  static fromEnv(env: Partial<BillingEnv>, fetchImpl?: typeof fetch): YappyGateway | undefined {
    const { YAPPY_API_URL, YAPPY_MERCHANT_ID, YAPPY_SECRET_KEY, YAPPY_WEBHOOK_SECRET } = env;
    if (!YAPPY_API_URL || !YAPPY_MERCHANT_ID || !YAPPY_SECRET_KEY || !YAPPY_WEBHOOK_SECRET) return undefined;
    const config: RealGatewayConfig = { provider: "yappy", apiUrl: YAPPY_API_URL, apiKey: YAPPY_SECRET_KEY, webhookSecret: YAPPY_WEBHOOK_SECRET, merchantId: YAPPY_MERCHANT_ID };
    return new YappyGateway(config, fetchImpl);
  }

  override startSetup(_x: StartSetupInput): Promise<SessionStart> {
    return Promise.reject(new GatewayUnsupportedError("yappy: no se registra como medio de pago automático"));
  }

  override charge(_x: ChargeInput): Promise<ChargeOutcome> {
    return Promise.reject(new GatewayUnsupportedError("yappy: pago iniciado por el cliente; no admite cobro automático"));
  }

  verifyWebhook(req: WebhookRequest): unknown {
    if (req.method !== "GET") throw new WebhookSignatureError("Yappy notifica por GET");
    return verifyYappyQuery(this.config.webhookSecret, req.query);
  }
}
