import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { closeBody, listRenewalsQuery, renewalBody, type RenewalBody, renewalPatch, RenewalsService, renewBody } from "../application/renewals.service.js";

const uuid = z.string().uuid();

/** Phase 8: "Vencimientos" — licences, warranties, domains and certificates per customer, with the 60-day notice. */
@ApiTags("clientes · vencimientos")
@ApiBearerAuth()
@Controller()
export class RenewalsController {
  constructor(@Inject(RenewalsService) private readonly renewals: RenewalsService) {}

  @Roles("admin", "coordinador", "ventas")
  @Get("renewals")
  @ApiOperation({ summary: "List renewals; ?within=60 = open rows expiring in the next 60 days (expired included)" })
  list(@Query(new ZodValidationPipe(listRenewalsQuery)) q: z.infer<typeof listRenewalsQuery>) {
    return this.renewals.list(q);
  }

  @Roles("admin", "coordinador", "ventas")
  @Get("renewals/summary")
  summary() {
    return this.renewals.summary();
  }

  @Roles("admin", "coordinador", "ventas")
  @Get("renewals/:id")
  get(@Param("id", new ZodValidationPipe(uuid)) id: string) {
    return this.renewals.get(id);
  }

  @Roles("admin", "coordinador", "ventas")
  @Post("accounts/:id/renewals")
  create(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(renewalBody)) body: RenewalBody, @CurrentUser() user: AuthUser | undefined) {
    return this.renewals.create(id, body, user);
  }

  @Roles("admin", "coordinador", "ventas")
  @Patch("renewals/:id")
  update(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(renewalPatch)) body: z.infer<typeof renewalPatch>, @CurrentUser() user: AuthUser | undefined) {
    return this.renewals.update(id, body, user);
  }

  @Roles("admin", "coordinador", "ventas")
  @Post("renewals/:id/renew")
  renew(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(renewBody)) body: z.infer<typeof renewBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.renewals.renew(id, body, user);
  }

  @Roles("admin", "coordinador", "ventas")
  @Post("renewals/:id/close")
  close(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(closeBody)) body: z.infer<typeof closeBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.renewals.close(id, body, user);
  }
}
