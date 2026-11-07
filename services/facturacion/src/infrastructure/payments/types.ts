/**
 * Payment gateway port (CONTRACT §6.1, revision 2). The application layer talks only to this interface;
 * `buildGateways(env)` (index.ts) returns the simulated or the real implementations.
 */

export type GatewayName = "tarjeta" | "ach" | "yappy";
export type PullGatewayName = "tarjeta" | "ach";

export interface GatewayCustomer {
  accountId: string;
  company: string;
  email: string;
  whatsapp: string;
}

export type ChargeOutcome =
  | { status: "aprobado"; gatewayRef: string }
  | { status: "rechazado"; gatewayRef?: string | undefined; code: string; message: string; methodInvalid: boolean }
  | { status: "pendiente"; gatewayRef: string };

export interface WebhookRequest {
  method: "GET" | "POST";
  headers: Record<string, string | undefined>;
  query: Record<string, string | undefined>;
  rawBody: Buffer;
}

export type GatewayNotification =
  | { kind: "pago"; externalId: string; sessionRef?: string | undefined; gatewayRef: string; status: "aprobado" | "rechazado"; code?: string | undefined; message?: string | undefined }
  | { kind: "medio"; externalId: string; sessionRef: string; status: "aprobado" | "rechazado"; tokenRef?: string | undefined; label?: string | undefined }
  | { kind: "reembolso"; externalId: string; gatewayRef: string; status: "aprobado" | "rechazado" };

export interface StartSetupInput {
  setupId: string;
  customer: GatewayCustomer;
  returnUrl: string;
}

export interface ChargeInput {
  idempotencyKey: string;
  tokenRef: string;
  amount: string;
  currency: "USD";
  description: string;
  invoiceNumber: string;
  attempt: number;
  customer: GatewayCustomer;
}

export interface StartPaymentInput {
  paymentId: string;
  amount: string;
  description: string;
  invoiceNumber: string;
  customer: GatewayCustomer;
  returnUrl: string;
}

export interface RefundInput {
  idempotencyKey: string;
  gatewayRef: string;
  amount: string;
}

export interface RefundOutcome {
  status: "aprobado" | "pendiente" | "rechazado";
  gatewayRef?: string | undefined;
  message?: string | undefined;
}

export interface SessionStart {
  sessionRef: string;
  redirectUrl?: string | undefined;
}

export interface PaymentGateway {
  readonly name: GatewayName;
  /** pull = can be a payment method on file (tarjeta, ach); page = pay-now only (yappy). Only pull gateways are offered on /cobro-automatico (§17 B4). */
  readonly mode: "pull" | "page";
  readonly simulated: boolean;
  /** Payment-method registration: hosted page of the provider (real) or a simulated session. A page gateway rejects. */
  startSetup(x: StartSetupInput): Promise<SessionStart>;
  /** Automatic charge of a stored method (pull gateways only; a page gateway rejects). idempotencyKey is sent to the provider. */
  charge(x: ChargeInput): Promise<ChargeOutcome>;
  /** One-off payment from the invoice page. */
  startPayment(x: StartPaymentInput): Promise<SessionStart>;
  refund(x: RefundInput): Promise<RefundOutcome>;
  /** §17 H3: the provider's state of a pending payment ("pendiente" = still no answer). */
  getStatus(x: { gatewayRef: string; idempotencyKey: string }): Promise<ChargeOutcome>;
  /** Verifies the signature (throws WebhookSignatureError → 401) and normalizes the notification (§17 M14). */
  parseWebhook(req: WebhookRequest): GatewayNotification;
}

/** DI token: `Map<GatewayName, PaymentGateway>`. */
export const PAYMENT_GATEWAYS = Symbol("PAYMENT_GATEWAYS");

export const PULL_GATEWAYS: readonly PullGatewayName[] = ["tarjeta", "ach"];

export function isPullGateway(g: GatewayName): g is PullGatewayName {
  return g === "tarjeta" || g === "ach";
}

/** Bad or missing webhook signature → HTTP 401. The message never contains the secret or the expected value. */
export class WebhookSignatureError extends Error {
  constructor(message = "firma del webhook no válida") {
    super(message);
    this.name = "WebhookSignatureError";
  }
}

/** A correctly signed webhook whose body or query cannot be understood → HTTP 400. */
export class WebhookPayloadError extends Error {
  constructor(message = "contenido del webhook no válido") {
    super(message);
    this.name = "WebhookPayloadError";
  }
}

/** The real adapter has no provider mapping yet (credentials phase): `"<gateway>: proveedor por definir"`. */
export class GatewayNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayNotConfiguredError";
  }
}

/** An operation the gateway's mode does not support (e.g. `charge` on Yappy, a page gateway, §17 B4). */
export class GatewayUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayUnsupportedError";
  }
}
