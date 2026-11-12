import { Controller, Headers, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "@vijor/service-kit";

import { WebhookService } from "../application/webhook.service.js";

/** What the controller needs from Express: Nest keeps the exact bytes (`rawBody: true` in the kit bootstrap). */
export interface RawBodyRequest {
  rawBody?: Buffer | undefined;
}
export interface StatusSink {
  status(code: number): unknown;
}

/**
 * Vijor NetOps → ERP (CONTRACT §3.1): `POST /api/v1/webhooks/netops`, public route authenticated by the HMAC
 * signature over the raw body. The answer (status code + body) comes from `WebhookService.ingest`; bodies above the
 * JSON limit are refused with 413 by the body parser before anything is stored.
 */
@ApiTags("integraciones · webhooks")
@Controller("webhooks")
export class WebhooksController {
  constructor(@Inject(WebhookService) private readonly webhooks: WebhookService) {}

  @Public()
  @Post("netops")
  @ApiOperation({ summary: "Vijor NetOps webhook (X-NetOps-Event, X-NetOps-Delivery, X-NetOps-Signature t=…,v1=…), idempotent by delivery id" })
  async netops(
    @Req() req: RawBodyRequest,
    @Headers("x-netops-event") event: string | undefined,
    @Headers("x-netops-delivery") delivery: string | undefined,
    @Headers("x-netops-signature") signature: string | undefined,
    @Res({ passthrough: true }) res: StatusSink,
  ): Promise<Record<string, unknown>> {
    const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.alloc(0);
    const answer = await this.webhooks.ingest(raw, { event, delivery, signature });
    res.status(answer.http);
    return answer.body;
  }
}
