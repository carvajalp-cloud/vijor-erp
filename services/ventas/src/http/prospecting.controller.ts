import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query, StreamableFile } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { ProposalsService } from "../application/proposals.service.js";
import { ProspectingService } from "../application/prospecting.service.js";

import {
  type ActivityBody,
  activityBody,
  type CompleteActivityBody,
  completeActivityBody,
  type ImportLeadsBody,
  importLeadsBody,
  type ListProposalsQuery,
  listProposalsQuery,
  type PendingQuery,
  pendingQuery,
  type ProposalActionBody,
  proposalActionBody,
  type ProposalBody,
  proposalBody,
  proposalPreviewBody,
  rescheduleActivityBody,
  uuidParam,
  weeklyQuery,
} from "./dto.js";

const teamBody = z
  .object({ profile: z.enum(["vendedora", "supervisora", "direccion"]).nullable(), active: z.boolean().optional(), name: z.string().trim().min(2).max(120).optional() })
  .strict();
const ownerParam = z.string().min(1).max(120);

/** Phase 8 (manual de los 90 días): prospecting, activities, pending lists, scorecard and project proposals. */
@ApiTags("ventas · prospección")
@ApiBearerAuth()
@Controller()
export class ProspectingController {
  constructor(
    @Inject(ProspectingService) private readonly prospecting: ProspectingService,
    @Inject(ProposalsService) private readonly proposals: ProposalsService,
  ) {}

  // ── import ──
  @Roles("admin", "ventas")
  @Post("lead-imports")
  @ApiOperation({ summary: "CSV of prospects (≤ 1000 rows); dryRun previews duplicates and issues without writing" })
  importLeads(@Body(new ZodValidationPipe(importLeadsBody)) body: ImportLeadsBody, @CurrentUser() user: AuthUser | undefined) {
    return this.prospecting.importCsv(body, user);
  }

  @Roles("admin", "ventas")
  @Get("lead-imports")
  importBatches() {
    return this.prospecting.batches();
  }

  // ── activities ──
  @Roles("admin", "ventas")
  @Get("leads/:id/activities")
  activities(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.prospecting.activitiesOf(id);
  }

  @Roles("admin", "ventas")
  @Post("leads/:id/activities")
  @ApiOperation({ summary: "Log a touch (call, WhatsApp, e-mail, LinkedIn, meeting, visit) and/or schedule the next step" })
  addActivity(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(activityBody)) body: ActivityBody, @CurrentUser() user: AuthUser | undefined) {
    return this.prospecting.addActivity(id, body, user);
  }

  @Roles("admin", "ventas")
  @Post("activities/:id/complete")
  complete(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(completeActivityBody)) body: CompleteActivityBody, @CurrentUser() user: AuthUser | undefined) {
    return this.prospecting.completeActivity(id, body, user);
  }

  @Roles("admin", "ventas")
  @Patch("activities/:id")
  reschedule(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(rescheduleActivityBody)) body: { dueAt: Date }, @CurrentUser() user: AuthUser | undefined) {
    return this.prospecting.reschedule(id, body.dueAt, user);
  }

  @Roles("admin", "ventas")
  @Delete("activities/:id")
  deleteTask(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.prospecting.deleteTask(id);
  }

  @Roles("admin", "ventas")
  @Get("pending")
  @ApiOperation({ summary: "Mis pendientes: tasks by bucket, open leads without a next step, today's prospects to contact" })
  pending(@Query(new ZodValidationPipe(pendingQuery)) q: PendingQuery, @CurrentUser() user: AuthUser | undefined) {
    return this.prospecting.pending(q, user);
  }

  // ── scorecard and team ──
  @Roles("admin", "ventas")
  @Get("reports/weekly-activity")
  weekly(@Query(new ZodValidationPipe(weeklyQuery)) q: { week?: string }) {
    return this.prospecting.weekly(q.week);
  }

  @Roles("admin", "ventas")
  @Get("sales-team")
  team() {
    return this.prospecting.team();
  }

  @Roles("admin")
  @Put("sales-team/:ownerId")
  setProfile(@Param("ownerId", new ZodValidationPipe(ownerParam)) ownerId: string, @Body(new ZodValidationPipe(teamBody)) body: z.infer<typeof teamBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.prospecting.setProfile(ownerId, body, user);
  }

  // ── project proposals ──
  @Roles("admin", "ventas")
  @Post("proposals/preview")
  preview(@Body(new ZodValidationPipe(proposalPreviewBody)) body: { lines: ProposalBody["lines"]; taxRate?: string }) {
    return this.proposals.preview(body.lines, body.taxRate);
  }

  @Roles("admin", "ventas")
  @Get("proposals")
  listProposals(@Query(new ZodValidationPipe(listProposalsQuery)) q: ListProposalsQuery) {
    return this.proposals.list(q);
  }

  @Roles("admin", "ventas")
  @Get("proposals/:id")
  getProposal(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    return this.proposals.get(id);
  }

  @Roles("admin", "ventas")
  @Post("leads/:id/proposals")
  createProposal(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(proposalBody)) body: ProposalBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.create(id, body, user);
  }

  @Roles("admin", "ventas")
  @Put("proposals/:id")
  updateProposal(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(proposalBody)) body: ProposalBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.update(id, body, user);
  }

  @Roles("admin", "ventas")
  @Post("proposals/:id/actions")
  @ApiOperation({ summary: "enviar_a_aprobacion · aprobar (admin) · devolver · marcar_enviada (renders and stores the PDF) · aceptar · rechazar · anular" })
  actOnProposal(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(proposalActionBody)) body: ProposalActionBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.act(id, body, user);
  }

  @Roles("admin", "ventas")
  @Get("proposals/:id/pdf")
  async proposalPdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    const f = await this.proposals.pdfOf(id);
    return new StreamableFile(f.buffer, { type: "application/pdf", disposition: `inline; filename="${f.filename}"`, length: f.buffer.length });
  }
}
