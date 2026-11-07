import { WebhookPayloadError, type WebhookRequest } from "../payments/types.js";
import { verifyHeaderHmac } from "../payments/webhook-signature.js";

import { type ElectronicInvoiceProvider, type FiscalDocument, type PacOutcome, type PacWebhookResult, PacNotConfiguredError } from "./types.js";

export interface RealPacConfig {
  provider: string;
  apiUrl: string;
  apiKey: string;
  webhookSecret: string;
}

export const PAC_HTTP_TIMEOUT_MS = 30_000;
/** Signature header of the PAC's webhooks (name confirmed with the chosen PAC in the credentials phase). */
export const PAC_SIGNATURE_HEADER = "x-signature";

/** DGI document type (§6.2): 01 "Factura de operación interna", 04 "Nota de crédito referente a una o varias facturas electrónicas". */
export function dgiDocumentType(kind: FiscalDocument["docKind"]): "01" | "04" {
  return kind === "factura" ? "01" : "04";
}

/** DGI receiver type: 01 contribuyente, 02 consumidor final, 03 gobierno, 04 extranjero. */
export function dgiReceiverType(kind: FiscalDocument["receiver"]["kind"]): "01" | "02" | "03" | "04" {
  switch (kind) {
    case "contribuyente":
      return "01";
    case "consumidor_final":
      return "02";
    case "gobierno":
      return "03";
    case "extranjero":
      return "04";
  }
}

/** A fiscal document never carries a negative item (P13): discounts are allocated to the items. */
export function assertNoNegativeItems(doc: FiscalDocument): void {
  for (const i of doc.items) {
    if (i.amount.trim().startsWith("-") || i.qty.trim().startsWith("-") || i.unitPrice.trim().startsWith("-")) {
      throw new Error(`fiscal document ${doc.number}: negative item ${i.code}`);
    }
  }
}

/**
 * §6.3 / §17.4: in real mode the customer PDF is the PAC's CAFE (with the QR code and the authorization protocol);
 * a real authorization without it is a technical error and is retried.
 */
export function requireCafe(outcome: PacOutcome): PacOutcome {
  if (outcome.status === "autorizado" && !outcome.simulated && (!outcome.cafePdf || outcome.cafePdf.length === 0)) {
    return { status: "error", message: "El PAC autorizó el documento sin entregar el CAFE; se reintenta" };
  }
  return outcome;
}

/**
 * Real PAC skeleton (PAC_MODE=real; PAC_PROVIDER, PAC_API_URL, PAC_API_KEY and PAC_WEBHOOK_SECRET required at boot).
 * The provider mapping throws `PacNotConfiguredError("PAC por definir")` until the owner picks the PAC.
 */
export class RealPac implements ElectronicInvoiceProvider {
  readonly simulated = false;

  constructor(
    private readonly config: RealPacConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get name(): string {
    return this.config.provider;
  }

  protected toProviderDocument(_doc: FiscalDocument): Record<string, unknown> {
    throw new PacNotConfiguredError("PAC por definir");
  }

  protected fromProviderResult(_res: unknown): PacOutcome {
    throw new PacNotConfiguredError("PAC por definir");
  }

  protected fromProviderNotification(_payload: unknown): PacWebhookResult {
    throw new PacNotConfiguredError("PAC por definir");
  }

  async issue(doc: FiscalDocument): Promise<PacOutcome> {
    assertNoNegativeItems(doc);
    const body = this.toProviderDocument(doc);
    const res = await this.fetchImpl(new URL("documents", this.config.apiUrl), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.config.apiKey}`, "idempotency-key": `${doc.docKind}:${doc.docId}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(PAC_HTTP_TIMEOUT_MS),
    });
    if (!res.ok) return { status: "error", message: `PAC HTTP ${res.status}` };
    const json: unknown = await res.json();
    return requireCafe(this.fromProviderResult(json));
  }

  /** Signature first (WebhookSignatureError → 401), then the provider mapping. */
  parseWebhook(req: WebhookRequest): PacWebhookResult {
    this.verifyWebhook(req);
    let payload: unknown;
    try {
      payload = JSON.parse(req.rawBody.toString("utf8")) as unknown;
    } catch {
      throw new WebhookPayloadError();
    }
    const result = this.fromProviderNotification(payload);
    return { ...result, outcome: requireCafe(result.outcome) };
  }

  verifyWebhook(req: WebhookRequest): void {
    verifyHeaderHmac({ secret: this.config.webhookSecret, rawBody: req.rawBody, headers: req.headers, header: PAC_SIGNATURE_HEADER });
  }
}
