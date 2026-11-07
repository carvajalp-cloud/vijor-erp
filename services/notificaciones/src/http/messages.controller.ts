import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { DB, type Database, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { NotifyService } from "../application/notify.service.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";

const limitQuery = z.coerce.number().int().min(1).max(500).default(100);
const devInboundBody = z.object({ from: z.string().min(6).max(20), text: z.string().min(1).max(4000), name: z.string().max(120).optional() }).strict();

@ApiTags("notificaciones")
@ApiBearerAuth()
@Controller()
export class MessagesController {
  constructor(
    @Inject(DB) private readonly db: Database<typeof schema>,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
  ) {}

  @Roles("admin", "ventas", "coordinador", "tecnico")
  @Get("messages")
  @ApiOperation({ summary: "Outbound and inbound message log (what was sent, to whom, status)" })
  messages(@Query("limit", new ZodValidationPipe(limitQuery)) limit: number) {
    return this.notify.listMessages(limit);
  }

  @Roles("admin", "ventas", "coordinador", "tecnico")
  @Get("conversations")
  conversations(@Query("limit", new ZodValidationPipe(limitQuery)) limit: number) {
    return this.notify.listConversations(limit);
  }

  @Roles("admin")
  @Post("dispatch")
  @ApiOperation({ summary: "Run one dispatch pass now (the service does it every second)" })
  async dispatch() {
    return { sent: await this.notify.tick() };
  }

  /** Dev/test only: pretend a WhatsApp message arrived (same path as the real webhook, minus Meta). */
  @Public()
  @Post("dev/whatsapp/inbound")
  @HttpCode(201)
  @ApiOperation({ summary: "DEV ONLY: simulate an inbound WhatsApp message" })
  async devInbound(@Body(new ZodValidationPipe(devInboundBody)) body: { from: string; text: string; name?: string }) {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") throw new ForbiddenException("dev only");
    const from = body.from.replace(/\D/g, "");
    const messageId = `wamid.sim.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    await this.db.transaction((tx) => this.notify.inbound(tx, { messageId, from, profileName: body.name, text: body.text, timestamp: new Date() }));
    return { messageId, from };
  }
}
