import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CustomerData, DB, type Database, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { NotifyService } from "../application/notify.service.js";
import { waId } from "../domain/templates.js";
import type { NotificacionesEnv } from "../infrastructure/adapters.js";
import * as schema from "../infrastructure/db/index.js";

const limitQuery = z.coerce.number().int().min(1).max(500).default(100);
/** Whole-query DTO (`?limit=8` keeps working); `ticketId` / `accountId` filter the correlation. */
export const messagesQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).default(100),
    ticketId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    templateCode: z.string().max(60).optional(),
    direction: z.enum(["in", "out"]).optional(),
  })
  .strict();
export type MessagesQuery = z.infer<typeof messagesQuery>;
const devInboundBody = z.object({ from: z.string().min(6).max(20), text: z.string().min(1).max(4000), name: z.string().max(120).optional() }).strict();

export interface NotifStatus {
  envName: string;
  whatsappMode: "real" | "simulated";
  emailMode: "real" | "simulated";
  internalWhatsapp: boolean;
  internalEmail: boolean;
}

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
  @CustomerData({ resource: "mensajes", account: "query:accountId" })
  @Get("messages")
  @ApiOperation({ summary: "Outbound and inbound message log (what was sent, to whom, status); filters by ticket, account, template, direction" })
  messages(@Query(new ZodValidationPipe(messagesQuery)) q: MessagesQuery) {
    return this.notify.listMessages(q);
  }

  @Roles("admin", "ventas", "coordinador", "tecnico")
  @Get("status")
  @ApiOperation({ summary: "Adapter modes and internal recipients (the demo and e2e abort unless both modes are simulated, N30)" })
  status(): NotifStatus {
    return {
      envName: this.env.ENV_NAME,
      whatsappMode: this.env.WHATSAPP_MODE,
      emailMode: this.env.EMAIL_MODE,
      internalWhatsapp: !!this.env.NOTIF_INTERNAL_WHATSAPP,
      internalEmail: !!this.env.NOTIF_INTERNAL_EMAIL,
    };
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
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") {
      throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    }
    const from = waId(body.from);
    const messageId = `wamid.sim.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    await this.db.transaction((tx) => this.notify.inbound(tx, { messageId, from, profileName: body.name, text: body.text, timestamp: new Date() }));
    return { messageId, from };
  }
}
