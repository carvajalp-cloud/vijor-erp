import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Query, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, type Database, ENV, LOGGER, type Logger, Public } from "@vijor/service-kit";

import { NotifyService } from "../application/notify.service.js";
import { parseWebhook, verifyMetaSignature } from "../domain/webhook.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";

/** WhatsApp Cloud API webhook (events-catalog.md § inbound webhooks): verification handshake + signed deliveries, idempotent by Meta id. */
@ApiTags("notificaciones · webhooks")
@Controller("webhooks")
export class WebhooksController {
  constructor(
    @Inject(DB) private readonly db: Database<typeof schema>,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Public()
  @Get("whatsapp")
  @ApiOperation({ summary: "Meta verification handshake" })
  verify(@Query("hub.mode") mode: string | undefined, @Query("hub.verify_token") token: string | undefined, @Query("hub.challenge") challenge: string | undefined) {
    if (mode === "subscribe" && token === this.env.WHATSAPP_VERIFY_TOKEN && challenge) return challenge;
    throw new ForbiddenException("verification failed");
  }

  @Public()
  @Post("whatsapp")
  @HttpCode(200)
  @ApiOperation({ summary: "Inbound messages and delivery statuses (X-Hub-Signature-256 verified)" })
  async receive(@Body() body: unknown, @Req() req: { rawBody?: Buffer; headers: Record<string, string | string[] | undefined> }) {
    if (this.env.WHATSAPP_MODE === "real" || this.env.WHATSAPP_APP_SECRET) {
      const header = req.headers["x-hub-signature-256"];
      const raw = req.rawBody ?? Buffer.from(JSON.stringify(body));
      if (!this.env.WHATSAPP_APP_SECRET || !verifyMetaSignature(raw, Array.isArray(header) ? header[0] : header, this.env.WHATSAPP_APP_SECRET)) {
        this.log.warn("whatsapp webhook: bad signature");
        throw new ForbiddenException("bad signature");
      }
    }
    const { messages, statuses } = parseWebhook(body);
    if (messages.length === 0 && statuses.length === 0) throw new BadRequestException("empty payload");
    let received = 0;
    await this.db.transaction(async (tx) => {
      for (const m of messages) {
        const r = await this.notify.inbound(tx, m);
        if (!r.duplicate) received++;
      }
      await this.notify.applyStatuses(tx, statuses);
    });
    return { received, statuses: statuses.length };
  }
}
