import {
  type ChargeInput,
  type ChargeOutcome,
  type GatewayName,
  GatewayNotConfiguredError,
  type GatewayNotification,
  type PaymentGateway,
  type RefundInput,
  type RefundOutcome,
  type SessionStart,
  type StartPaymentInput,
  type StartSetupInput,
  type WebhookRequest,
} from "./types.js";

/** Configuration of one real gateway; validated at boot (`validateBillingEnv`), never logged. */
export interface RealGatewayConfig {
  provider: string;
  apiUrl: string;
  apiKey: string;
  webhookSecret: string;
  merchantId?: string | undefined;
}

export const GATEWAY_HTTP_TIMEOUT_MS = 30_000;

/**
 * Shared skeleton of the real gateways (CONTRACT §6.1): HTTP through `fetch` with a 30-s timeout and the idempotency
 * key header; each subclass verifies its own webhooks and isolates the provider mapping in `toProvider*` /
 * `fromProvider*`, which throw `GatewayNotConfiguredError("<gateway>: proveedor por definir")` until the owner picks
 * the provider (credentials phase: mapping + sandbox test).
 */
export abstract class RealGatewayBase implements PaymentGateway {
  abstract readonly name: GatewayName;
  abstract readonly mode: "pull" | "page";
  readonly simulated = false;

  constructor(
    protected readonly config: RealGatewayConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  protected notConfigured(): never {
    throw new GatewayNotConfiguredError(`${this.name}: proveedor por definir`);
  }

  /** POST JSON to the provider. Errors name the gateway and the HTTP status only (no body, no key). */
  protected async post(path: string, body: unknown, idempotencyKey: string): Promise<unknown> {
    const res = await this.fetchImpl(new URL(path, this.config.apiUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.apiKey}`,
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GATEWAY_HTTP_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`${this.name}: HTTP ${res.status}`);
    const json: unknown = await res.json();
    return json;
  }

  // Provider mapping (one function per direction; credentials phase).
  protected toProviderSetup(_x: StartSetupInput): Record<string, unknown> {
    return this.notConfigured();
  }
  protected toProviderCharge(_x: ChargeInput): Record<string, unknown> {
    return this.notConfigured();
  }
  protected toProviderPayment(_x: StartPaymentInput): Record<string, unknown> {
    return this.notConfigured();
  }
  protected toProviderRefund(_x: RefundInput): Record<string, unknown> {
    return this.notConfigured();
  }
  protected fromProviderSession(_res: unknown): SessionStart {
    return this.notConfigured();
  }
  protected fromProviderResult(_res: unknown): ChargeOutcome {
    return this.notConfigured();
  }
  protected fromProviderRefund(_res: unknown): RefundOutcome {
    return this.notConfigured();
  }
  protected fromProviderNotification(_payload: unknown): GatewayNotification {
    return this.notConfigured();
  }

  async startSetup(x: StartSetupInput): Promise<SessionStart> {
    const body = this.toProviderSetup(x);
    return this.fromProviderSession(await this.post("setups", body, `setup:${x.setupId}`));
  }

  async charge(x: ChargeInput): Promise<ChargeOutcome> {
    const body = this.toProviderCharge(x);
    return this.fromProviderResult(await this.post("charges", body, x.idempotencyKey));
  }

  async startPayment(x: StartPaymentInput): Promise<SessionStart> {
    const body = this.toProviderPayment(x);
    return this.fromProviderSession(await this.post("payments", body, `pay:${x.paymentId}`));
  }

  async refund(x: RefundInput): Promise<RefundOutcome> {
    const body = this.toProviderRefund(x);
    return this.fromProviderRefund(await this.post("refunds", body, x.idempotencyKey));
  }

  async getStatus(x: { gatewayRef: string; idempotencyKey: string }): Promise<ChargeOutcome> {
    return this.fromProviderResult(await this.post("status", { gatewayRef: x.gatewayRef }, x.idempotencyKey));
  }

  /** Verifies the signature with the gateway's secret (throws WebhookSignatureError), then maps the payload. */
  parseWebhook(req: WebhookRequest): GatewayNotification {
    return this.fromProviderNotification(this.verifyWebhook(req));
  }

  /** Signature verification only (unit-tested); returns the verified payload. */
  abstract verifyWebhook(req: WebhookRequest): unknown;
}

/** Parses a verified JSON body; a body that is not JSON is left as text for the mapping to reject. */
export function jsonOrText(rawBody: Buffer): unknown {
  const text = rawBody.toString("utf8");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
