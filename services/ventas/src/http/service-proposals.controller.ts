import { Body, Controller, Get, Inject, Param, Post, Put, Query, StreamableFile } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import {
  type CommissionActionBody,
  commissionActionBody,
  type ListCommissionsQuery,
  listCommissionsQuery,
  type ListServiceProposalsQuery,
  listServiceProposalsQuery,
  type SellerProfileBody,
  sellerProfileBody,
  type ServiceProposalActionBody,
  serviceProposalActionBody,
  type ServiceProposalBody,
  serviceProposalBody,
  type ServiceProposalSendBody,
  serviceProposalSendBody,
} from "../application/inputs.js";
import { ServiceProposalsService } from "../application/service-proposals.service.js";

const uuidParam = z.string().uuid();

/** A4 (Phase 9, ADR-0018): 2027 service proposals (wizard in the lead card), commissions and sellers. */
@ApiTags("ventas · servicios 2027")
@ApiBearerAuth()
@Controller()
export class ServiceProposalsController {
  constructor(@Inject(ServiceProposalsService) private readonly proposals: ServiceProposalsService) {}

  @Roles("admin", "ventas")
  @Get("service-proposals/presets")
  @ApiOperation({ summary: "Step 1: packages and services with their catalogue price (no cost)" })
  presets() {
    return this.proposals.presets();
  }

  @Roles("admin", "ventas")
  @Post("service-proposals/preview")
  @ApiOperation({ summary: "Step 3: totals, first payment, 12-month value and whether it needs approval (cost/margin for admin only)" })
  preview(@Body(new ZodValidationPipe(serviceProposalBody)) body: ServiceProposalBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.preview(body, user);
  }

  @Roles("admin", "ventas")
  @Get("service-proposals")
  list(@Query(new ZodValidationPipe(listServiceProposalsQuery)) q: ListServiceProposalsQuery, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.list(q, user);
  }

  @Roles("admin", "ventas")
  @Get("service-proposals/:id")
  get(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.get(id, user);
  }

  @Roles("admin", "ventas")
  @Post("leads/:id/service-proposals")
  create(@Param("id", new ZodValidationPipe(uuidParam)) leadId: string, @Body(new ZodValidationPipe(serviceProposalBody)) body: ServiceProposalBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.create(leadId, body, user);
  }

  @Roles("admin", "ventas")
  @Put("service-proposals/:id")
  update(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(serviceProposalBody)) body: ServiceProposalBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.update(id, body, user);
  }

  @Roles("admin", "ventas")
  @Post("service-proposals/:id/actions")
  @ApiOperation({ summary: "aprobar (admin) · devolver (with a reason) · anular" })
  act(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(serviceProposalActionBody)) body: ServiceProposalActionBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.act(id, body, user);
  }

  @Roles("admin", "ventas")
  @Post("service-proposals/:id/send")
  @ApiOperation({ summary: "WhatsApp or Correo: stores the PDF, creates and sends the quote (customer link)" })
  send(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(serviceProposalSendBody)) body: ServiceProposalSendBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.send(id, body, user);
  }

  @Roles("admin", "ventas")
  @Get("service-proposals/:id/pdf")
  async pdf(@Param("id", new ZodValidationPipe(uuidParam)) id: string) {
    const f = await this.proposals.pdfOf(id);
    return new StreamableFile(f.buffer, { type: "application/pdf", disposition: `inline; filename="${f.filename}"`, length: f.buffer.length });
  }

  @Roles("admin")
  @Get("admin/commissions")
  commissions(@Query(new ZodValidationPipe(listCommissionsQuery)) q: ListCommissionsQuery) {
    return this.proposals.listCommissions(q);
  }

  @Roles("admin")
  @Post("admin/commissions/:id/actions")
  @ApiOperation({ summary: "pagar (only once released: 3 paid invoices) · anular" })
  commissionAction(@Param("id", new ZodValidationPipe(uuidParam)) id: string, @Body(new ZodValidationPipe(commissionActionBody)) body: CommissionActionBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.actOnCommission(id, body, user);
  }

  @Roles("admin")
  @Put("admin/sales-team/:ownerId/profile")
  @ApiOperation({ summary: "commission_eligible (the partner earns none), phone and e-mail printed on the proposals" })
  sellerProfile(@Param("ownerId", new ZodValidationPipe(z.string().min(1).max(200))) ownerId: string, @Body(new ZodValidationPipe(sellerProfileBody)) body: SellerProfileBody, @CurrentUser() user: AuthUser | undefined) {
    return this.proposals.setSellerProfile(ownerId, body, user);
  }
}
