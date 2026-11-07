import { BadRequestException, Controller, Get, HttpCode, Inject, Param, Post, Req, UnauthorizedException } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, LOGGER, type Logger, Public } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";

import { PacService } from "../application/pac.service.js";
import { PaymentsService } from "../application/payments.service.js";
import { type FactDb, fail } from "../application/support.js";
import * as schema from "../infrastructure/db/index.js";
import { ELECTRONIC_INVOICE_PROVIDER, type ElectronicInvoiceProvider } from "../infrastructure/pac/index.js";
import { type GatewayName, PAYMENT_GATEWAYS, type PaymentGateway, type WebhookRequest } from "../infrastructure/payments/index.js";

/** The raw request of a webhook (typed structurally: no `@types/express`). */
interface RawReq {
  method: string;
  rawBody?: Buffer | undefined;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
}

function toWebhook(req: RawReq): WebhookRequest {
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
  const query: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.query ?? {})) query[k] = typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : undefined;
  const rawBody = req.rawBody ?? (req.body !== undefined && req.method === "POST" ? Buffer.from(JSON.stringify(req.body)) : Buffer.alloc(0));
  return { method: req.method === "GET" ? "GET" : "POST", headers, query, rawBody };
}

/** Signature errors → 401, unreadable payloads → 400 (the adapters name the error class). */
function mapAdapterError(err: unknown): never {
  const name = (err as { name?: string } | null)?.name;
  if (name === "WebhookSignatureError") throw new UnauthorizedException("firma del webhook no válida");
  if (name === "WebhookPayloadError") throw new BadRequestException("contenido del webhook no válido");
  throw err;
}

/**
 * F11: gateway and PAC notifications (`@Public()`, signed). The adapter verifies the signature; `webhook_inbox
 * (source, external_id)` makes redeliveries no-ops; the same application methods as the simulators run.
 */
@ApiTags("facturacion · webhooks")
@Controller("webhooks")
export class WebhooksController {
  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: Map<GatewayName, PaymentGateway>,
    @Inject(ELECTRONIC_INVOICE_PROVIDER) private readonly pac: ElectronicInvoiceProvider,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(PacService) private readonly pacService: PacService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Public()
  @Get("pagos/:gateway")
  @HttpCode(200)
  @ApiOperation({ summary: "Gateway notification by GET (Yappy Botón de Pago: query hash, §17 M14)" })
  paymentGet(@Param("gateway") gateway: string, @Req() req: RawReq) {
    return this.payment(gateway, req);
  }

  @Public()
  @Post("pagos/:gateway")
  @HttpCode(200)
  @ApiOperation({ summary: "Gateway notification by POST (header HMAC over the raw body)" })
  paymentPost(@Param("gateway") gateway: string, @Req() req: RawReq) {
    return this.payment(gateway, req);
  }

  private async payment(gateway: string, req: RawReq) {
    const gw = this.gateways.get(gateway as GatewayName);
    if (!gw) throw fail.notFound("Pasarela desconocida.");
    let n: ReturnType<PaymentGateway["parseWebhook"]>;
    try {
      n = gw.parseWebhook(toWebhook(req));
    } catch (err) {
      mapAdapterError(err);
    }
    const source = `pagos:${gw.name}`;
    const applied = await this.db.transaction(async (tx) => {
      const claimed = await tx
        .insert(schema.webhookInbox)
        .values({ source, externalId: n.externalId, payload: n })
        .onConflictDoNothing()
        .returning({ id: schema.webhookInbox.externalId });
      if (claimed.length === 0) return null;
      const ok = await this.payments.applyNotification(tx, n, new Date());
      await tx
        .update(schema.webhookInbox)
        .set({ processedAt: new Date() })
        .where(and(eq(schema.webhookInbox.source, source), eq(schema.webhookInbox.externalId, n.externalId)));
      return ok;
    });
    if (applied === null) this.log.debug({ source, externalId: n.externalId }, "duplicate gateway webhook");
    return { received: true, duplicate: applied === null };
  }

  @Public()
  @Post("pac")
  @HttpCode(200)
  @ApiOperation({ summary: "PAC asynchronous answer (signed)" })
  async pacWebhook(@Req() req: RawReq) {
    let r: ReturnType<ElectronicInvoiceProvider["parseWebhook"]>;
    try {
      r = this.pac.parseWebhook(toWebhook(req));
    } catch (err) {
      mapAdapterError(err);
    }
    const claimed = await this.db
      .insert(schema.webhookInbox)
      .values({ source: "pac", externalId: r.externalId, payload: { docId: r.docId, status: r.outcome.status } })
      .onConflictDoNothing()
      .returning({ id: schema.webhookInbox.externalId });
    if (claimed.length === 0) return { received: true, duplicate: true };
    const [inv] = await this.db.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.id, r.docId));
    await this.pacService.applyResult(inv ? "factura" : "nota_credito", r.docId, r.outcome, new Date());
    await this.db
      .update(schema.webhookInbox)
      .set({ processedAt: new Date() })
      .where(and(eq(schema.webhookInbox.source, "pac"), eq(schema.webhookInbox.externalId, r.externalId)));
    return { received: true, duplicate: false };
  }
}
