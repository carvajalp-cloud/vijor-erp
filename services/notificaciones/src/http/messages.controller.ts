import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, CustomerData, DB, type Database, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";

import { AgentService } from "../application/agent.service.js";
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
    channel: z.enum(["whatsapp", "email"]).optional(),
  })
  .strict();
export type MessagesQuery = z.infer<typeof messagesQuery>;
const devInboundBody = z.object({ from: z.string().min(6).max(20), text: z.string().min(1).max(4000), name: z.string().max(120).optional() }).strict();

/**
 * Phase 6 (CONTRACT §5.4, B2): the only subjects `GET /dev/outbox` shows (the demo and the e2e check the BAJA paths and
 * the outcome of mercadeo messages with it).
 */
export const DEV_OUTBOX_SUBJECTS = [
  "notificaciones.preferencia.cambiada.v1",
  "notificaciones.whatsapp.recibido.v1",
  "notificaciones.mensaje.enviado.v1",
  "notificaciones.mensaje.fallido.v1",
] as const;

export const devOutboxQuery = z
  .object({
    subject: z.string().min(1).max(120).optional(),
    since: z.string().datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;

export interface NotifStatus {
  envName: string;
  whatsappMode: "real" | "simulated";
  emailMode: "real" | "simulated";
  internalWhatsapp: boolean;
  internalEmail: boolean;
  /** Phase 6 (§5.4): addresses suppressed for mercadeo messages (a count, never an address). */
  suppressions: number;
  accountantEmail: boolean;
  marketingReplyTo: boolean;
}

function assertDev(env: NotificacionesEnv): void {
  if (env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") {
    throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
  }
}

/** Phase O3: what the ERP may send through Vijor's WhatsApp (never free text). */
export const ERP_SEND_TEMPLATES = ["autodiagnostico_enlace"] as const;
export const erpSendBody = z
  .object({
    to: z.string().regex(/^\+?[\d\s-]{7,20}$/),
    templateCode: z.enum(ERP_SEND_TEMPLATES),
    variables: z.record(z.string().max(500)),
    leadId: z.string().uuid().optional(),
  })
  .strict();

@ApiTags("notificaciones")
@ApiBearerAuth()
@Controller()
export class MessagesController {
  constructor(
    @Inject(DB) private readonly db: Database<typeof schema>,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(AgentService) private readonly agent: AgentService,
  ) {}

  @Roles("admin")
  @Get("agente/resumen")
  @ApiOperation({ summary: "WhatsApp AI agent: on/off, monthly cap, this month's turns and spend" })
  agentSummary() {
    return this.agent.summary();
  }

  @Roles("admin")
  @Get("agente/permisos/:accountId")
  @ApiOperation({ summary: "Plan C: may the AI agent answer this customer's questions on WhatsApp?" })
  async agentPermission(@Param("accountId", ParseUUIDPipe) accountId: string) {
    const [r] = await this.db.select().from(schema.agentPermissions).where(eq(schema.agentPermissions.accountId, accountId));
    return { accountId, allowed: r?.allowed ?? false, agentOn: this.agent.enabled, byName: r?.byName ?? null, at: r?.at ?? null };
  }

  @Roles("admin")
  @Post("agente/permisos/:accountId")
  @HttpCode(200)
  @ApiOperation({ summary: "Plan C: Pablo allows or stops the AI agent for one customer" })
  async setAgentPermission(@Param("accountId", ParseUUIDPipe) accountId: string, @Body(new ZodValidationPipe(z.object({ allowed: z.boolean() }).strict())) body: { allowed: boolean }, @CurrentUser() user: AuthUser | undefined) {
    const byName = user?.name ?? user?.sub ?? "admin";
    await this.db
      .insert(schema.agentPermissions)
      .values({ accountId, allowed: body.allowed, byName })
      .onConflictDoUpdate({ target: schema.agentPermissions.accountId, set: { allowed: body.allowed, byName, at: new Date() } });
    return this.agentPermission(accountId);
  }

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
  async status(): Promise<NotifStatus> {
    return {
      envName: this.env.ENV_NAME,
      whatsappMode: this.env.WHATSAPP_MODE,
      emailMode: this.env.EMAIL_MODE,
      internalWhatsapp: !!this.env.NOTIF_INTERNAL_WHATSAPP,
      internalEmail: !!this.env.NOTIF_INTERNAL_EMAIL,
      suppressions: await this.notify.countSuppressions(),
      accountantEmail: !!this.env.NOTIF_ACCOUNTANT_EMAIL,
      marketingReplyTo: !!this.notify.marketingReplyTo(),
    };
  }

  @Roles("admin", "ventas", "coordinador", "tecnico")
  @Get("conversations")
  conversations(@Query("limit", new ZodValidationPipe(limitQuery)) limit: number) {
    return this.notify.listConversations(limit);
  }

  @Roles("admin", "ventas")
  @Post("whatsapp/enviar")
  @HttpCode(201)
  @ApiOperation({ summary: "Send an allow-listed template to a customer through Vijor's WhatsApp (first contacts wait for an admin)" })
  async erpSend(@Body(new ZodValidationPipe(erpSendBody)) body: z.infer<typeof erpSendBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.notify.sendFromErp({ ...body, by: user?.name ?? user?.sub ?? "erp", admin: !!user?.roles?.includes("admin") });
  }

  @Roles("admin")
  @Get("whatsapp/retenidos")
  @ApiOperation({ summary: "WhatsApp first contacts waiting for an admin's authorization (Vijor never writes first without it)" })
  held() {
    return this.notify.listHeld();
  }

  @Roles("admin")
  @Post("whatsapp/retenidos/:id/autorizar")
  @HttpCode(200)
  @ApiOperation({ summary: "Authorize one held WhatsApp: it goes back to the queue and leaves" })
  async authorize(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser | undefined) {
    if (!(await this.notify.authorizeHeld(id, user?.name ?? user?.sub ?? "admin"))) throw new NotFoundException({ message: "El mensaje ya no está retenido" });
    return { ok: true };
  }

  @Roles("admin")
  @Post("whatsapp/retenidos/:id/descartar")
  @HttpCode(200)
  @ApiOperation({ summary: "Discard one held WhatsApp: it never leaves" })
  async discard(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser | undefined) {
    if (!(await this.notify.discardHeld(id, user?.name ?? user?.sub ?? "admin"))) throw new NotFoundException({ message: "El mensaje ya no está retenido" });
    return { ok: true };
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
    assertDev(this.env);
    const from = waId(body.from);
    const messageId = `wamid.sim.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    await this.db.transaction((tx) => this.notify.inbound(tx, { messageId, from, profileName: body.name, text: body.text, timestamp: new Date() }));
    return { messageId, from };
  }

  /** Dev/test only (Phase 6, B2; Phase-3 N23 pattern): newest outbox rows of the allow-listed subjects. */
  @Roles("admin")
  @Get("dev/outbox")
  @ApiOperation({ summary: "DEV ONLY: newest outbox rows of preferencia.cambiada, whatsapp.recibido, mensaje.enviado and mensaje.fallido" })
  async devOutbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: DevOutboxQuery) {
    assertDev(this.env);
    const allowed: readonly string[] = DEV_OUTBOX_SUBJECTS;
    if (q.subject && !allowed.includes(q.subject)) return [];
    const rows = await this.db
      .select()
      .from(schema.outbox)
      .where(and(q.subject ? eq(schema.outbox.subject, q.subject) : inArray(schema.outbox.subject, [...DEV_OUTBOX_SUBJECTS]), ...(q.since ? [gte(schema.outbox.occurredAt, new Date(q.since))] : [])))
      .orderBy(desc(schema.outbox.occurredAt))
      .limit(q.limit);
    return rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      occurredAt: r.occurredAt.toISOString(),
      correlationId: r.correlationId,
      publishedAt: r.publishedAt?.toISOString() ?? null,
      payload: (r.envelope as { payload: unknown }).payload,
    }));
  }
}
