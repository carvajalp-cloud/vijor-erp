import { type BillingEnv, isDevEnv, validateBillingEnv } from "../env.js";

import { AchGateway } from "./ach.gateway.js";
import { CardGateway } from "./card.gateway.js";
import { SimulatedGateway } from "./simulated.gateway.js";
import type { GatewayName, PaymentGateway } from "./types.js";
import { YappyGateway } from "./yappy.gateway.js";

export * from "./types.js";
export * from "./webhook-signature.js";
export * from "./simulated.gateway.js";
export { RealGatewayBase, type RealGatewayConfig, GATEWAY_HTTP_TIMEOUT_MS } from "./real-gateway.base.js";
export { YappyGateway } from "./yappy.gateway.js";
export { CardGateway, CARD_SIGNATURE_HEADER } from "./card.gateway.js";
export { AchGateway, ACH_SIGNATURE_HEADER } from "./ach.gateway.js";

/**
 * The gateways this environment offers (`/status.gateways`), in the order tarjeta, ach, yappy.
 * - simulated: the three simulated gateways — only in dev/test/staging; never in prod (with BILLING_ENABLED=false
 *   prod boots in simulated mode and gets an empty map, so nothing can be "paid" there);
 * - real: one class per gateway whose variables are all set.
 * Runs `validateBillingEnv` first, so a misconfigured environment never gets a gateway.
 */
export function buildGateways(env: BillingEnv, fetchImpl?: typeof fetch): Map<GatewayName, PaymentGateway> {
  validateBillingEnv(env);
  const map = new Map<GatewayName, PaymentGateway>();
  if (env.PAYMENTS_MODE === "simulated") {
    if (env.ENV_NAME === "prod") return map;
    for (const g of ["tarjeta", "ach", "yappy"] as const) map.set(g, new SimulatedGateway(g));
    return map;
  }
  const card = CardGateway.fromEnv(env, fetchImpl);
  const ach = AchGateway.fromEnv(env, fetchImpl);
  const yappy = YappyGateway.fromEnv(env, fetchImpl);
  if (card) map.set("tarjeta", card);
  if (ach) map.set("ach", ach);
  if (yappy) map.set("yappy", yappy);
  return map;
}

/** Dev simulators of the payment pages answer only in dev/test and only with simulated gateways (P20). */
export function simulatorsAllowed(env: Pick<BillingEnv, "ENV_NAME" | "PAYMENTS_MODE">): "ok" | "dev_only" | "modo_real" {
  if (!isDevEnv(env.ENV_NAME)) return "dev_only";
  if (env.PAYMENTS_MODE === "real") return "modo_real";
  return "ok";
}
