import { Body, ConflictException, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, CustomerData, DB, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { SecurityService } from "../application/security.service.js";
import { type MesaDb, problem } from "../application/support.js";
import { TicketsService } from "../application/tickets.service.js";
import { VisitsService } from "../application/visits.service.js";

import {
  type AssignBody,
  type CloseSecurityBody,
  type ConfirmSecurityBody,
  type CreateTicketBody,
  type NoteOnlyBody,
  type PatchTicketBody,
  type ResolveBody,
  type ScheduleVisitBody,
  type StatusBody,
  type TicketEventBody,
  type TicketListQuery,
  type UpdateSecurityBody,
  assignBody,
  closeSecurityBody,
  confirmSecurityBody,
  createTicketBody,
  noteOnlyBody,
  orEmpty,
  patchTicketBody,
  resolveBody,
  scheduleVisitBody,
  statusBody,
  ticketEventBody,
  ticketListQuery,
  updateSecurityBody,
  uuidParam,
} from "./dto.js";
import { type ReplyHeaders, respond } from "./support.js";
import type { HelpdeskStats, ScheduleVisitResult, SlaPolicyView, TicketDetail, TicketListItem } from "./views.js";

/** The single ticket queue (CONTRACT §4.3). R1 = admin, coordinador, tecnico; R2 = admin, coordinador; R3 = R1 + ventas. */
@ApiTags("mesa · tickets")
@ApiBearerAuth()
@Controller()
export class TicketsController {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}

  @Roles("admin", "coordinador", "tecnico", "ventas")
  @Get("tickets")
  @CustomerData({ resource: "tickets", account: "query:accountId" }) // Phase 5: recorded only when filtered by account
  @ApiOperation({ summary: "The queue: open first, then breached/at-risk SLA, then priority, then the oldest" })
  list(@Query(new ZodValidationPipe(ticketListQuery)) q: TicketListQuery): Promise<TicketListItem[]> {
    return this.db.transaction((tx) => this.tickets.list(tx, q, new Date()));
  }

  @Roles("admin", "coordinador", "tecnico", "ventas")
  @Get("tickets/:id")
  @CustomerData({ resource: "ticket", account: "result", id: "param:id", label: "number" })
  detail(@Param("id", new ZodValidationPipe(uuidParam)) id: string): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.tickets.detail(tx, id, new Date()));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("tickets")
  @ApiOperation({ summary: "Manual ticket (ERP; e-mail and phone requests)" })
  create(@Body(new ZodValidationPipe(createTicketBody)) body: CreateTicketBody, @CurrentUser() user: AuthUser | undefined): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.tickets.createManual(tx, body, user));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Patch("tickets/:id")
  @ApiOperation({ summary: "Correct the classification, subject, site or (admin/coordinador) account" })
  patch(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(patchTicketBody)) body: PatchTicketBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.tickets.patch(tx, id, body, user));
  }

  @Roles("admin", "coordinador")
  @Post("tickets/:id/assign")
  @HttpCode(200)
  assign(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(assignBody)) body: AssignBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.tickets.assign(tx, id, body.assigneeId, user));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("tickets/:id/status")
  @HttpCode(200)
  @ApiOperation({ summary: "asignado | en_proceso | esperando_cliente (pauses the response clock)" })
  async status(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(statusBody)) body: StatusBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.tickets.setStatus(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("tickets/:id/events")
  @ApiOperation({ summary: "Staff reply to the customer (mensaje, sent by WhatsApp) or internal note (nota)" })
  async addEvent(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(ticketEventBody)) body: TicketEventBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.tickets.addEvent(tx, id, body, user)));
  }

  @Roles("admin", "coordinador", "tecnico")
  @Post("tickets/:id/resolve")
  @HttpCode(200)
  @ApiOperation({ summary: "Resolve: the note stays internal, only customerSummary reaches the customer" })
  async resolve(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(resolveBody)) body: ResolveBody,
    @CurrentUser() user: AuthUser | undefined,
    @Res({ passthrough: true }) res: ReplyHeaders,
  ): Promise<unknown> {
    return respond(res, await this.db.transaction((tx) => this.tickets.resolve(tx, id, body, user)));
  }

  @Roles("admin", "coordinador")
  @Post("tickets/:id/close")
  @HttpCode(200)
  @ApiOperation({ summary: "Close a resolved ticket; the body ({note?}) may be omitted" })
  close(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(orEmpty(noteOnlyBody))) body: NoteOnlyBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.tickets.close(tx, id, body.note, user));
  }

  @Roles("admin", "coordinador")
  @Post("tickets/:id/visits")
  @ApiOperation({ summary: "On-site visit on the next on-site business day (first free slot); 409 sin_cupo keeps the attempt in the timeline" })
  async scheduleVisit(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(scheduleVisitBody)) body: ScheduleVisitBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<ScheduleVisitResult> {
    const outcome = await this.db.transaction((tx) => this.visits.scheduleForTicket(tx, id, body, user));
    // F4.2.4: the transaction above committed the ticket event; the 409 is raised outside it.
    if (!outcome.ok) throw new ConflictException(problem("sin_cupo", outcome.message));
    return outcome.result;
  }

  // ── A1: security incident (§5.2.6) ─────────────────────────────────────

  @Roles("admin", "coordinador")
  @Post("tickets/:id/security")
  @ApiOperation({ summary: "Confirm a security incident: kind incidente_seguridad, the 72-hour clock and the immediate notice" })
  confirmSecurity(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(confirmSecurityBody)) body: ConfirmSecurityBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.security.confirm(tx, id, body, user));
  }

  @Roles("admin", "coordinador")
  @Patch("tickets/:id/security")
  updateSecurity(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(updateSecurityBody)) body: UpdateSecurityBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.security.update(tx, id, body, user));
  }

  @Roles("admin", "coordinador")
  @Post("tickets/:id/security/close")
  @HttpCode(200)
  @ApiOperation({ summary: "Close the security follow-up (the customer informed ANTAI, or no personal data); a note is required" })
  closeSecurity(
    @Param("id", new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(closeSecurityBody)) body: CloseSecurityBody,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<TicketDetail> {
    return this.db.transaction((tx) => this.security.close(tx, id, body, user));
  }

  @Roles("admin", "coordinador", "tecnico", "ventas")
  @Get("stats/helpdesk")
  stats(): Promise<HelpdeskStats> {
    return this.db.transaction((tx) => this.tickets.stats(tx, new Date()));
  }

  @Roles("admin", "coordinador")
  @Get("sla/policies")
  policies(): Promise<SlaPolicyView[]> {
    return this.db.transaction((tx) => this.tickets.policies(tx));
  }
}
