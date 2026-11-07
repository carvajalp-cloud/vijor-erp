import { Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { AccountsService } from "../application/accounts.service.js";

const uuid = z.string().uuid();
const accountStatus = z.enum(["activo", "suspendido", "cancelado"]).optional();
const contractStatus = z.enum(["activo", "por_vencer", "renovado", "cancelado"]).optional();
const cancelBody = z.object({ reason: z.string().trim().max(500).optional() }).strict();

@ApiTags("clientes")
@ApiBearerAuth()
@Controller()
export class AccountsController {
  constructor(@Inject(AccountsService) private readonly accounts: AccountsService) {}

  @Roles("admin", "ventas", "coordinador", "contador", "tecnico")
  @Get("accounts")
  list(@Query("status", new ZodValidationPipe(accountStatus)) status: string | undefined) {
    return this.accounts.list(status);
  }

  @Roles("admin", "ventas", "coordinador", "contador", "tecnico")
  @Get("accounts/:id")
  get(@Param("id", new ZodValidationPipe(uuid)) id: string) {
    return this.accounts.get(id);
  }

  @Roles("admin", "ventas", "coordinador", "contador")
  @Get("contracts")
  contracts(@Query("status", new ZodValidationPipe(contractStatus)) status: string | undefined) {
    return this.accounts.listContracts(status);
  }

  @Roles("admin")
  @Post("contracts/:id/cancel")
  @ApiOperation({ summary: "Record a cancellation; within 30 days of the start it is a guarantee cancellation (credit in billing)" })
  cancel(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(cancelBody)) body: { reason?: string }, @CurrentUser() user: AuthUser | undefined) {
    return this.accounts.cancel(id, body.reason, user);
  }

  @Roles("admin")
  @Post("jobs/lifecycle")
  @ApiOperation({ summary: "Run the daily notices/renewals pass now (the scheduler runs it at 06:15 Panamá)" })
  lifecycle() {
    return this.accounts.dailyLifecycle();
  }
}
