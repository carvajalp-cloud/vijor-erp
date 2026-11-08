import { Body, Controller, Get, Inject, Param, Patch, Post, Put } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles } from "@vijor/service-kit";

import { ChartService } from "../application/chart.service.js";
import { RetryService } from "../application/retry.service.js";
import { actorOf, fail } from "../application/support.js";

import {
  type CreateAccountBody,
  type SetRoleBody,
  SpanishZodPipe,
  UUID_PARAM,
  type UpdateAccountBody,
  createAccountBody,
  setRoleBody,
  updateAccountBody,
} from "./dto.js";

/** Chart of accounts and role mapping (D3, §5.1). Read: admin, contador; write: admin, contador (`admin` always passes). */
@ApiTags("contabilidad · plan de cuentas")
@Controller()
export class AccountsController {
  constructor(
    @Inject(ChartService) private readonly chart: ChartService,
    @Inject(RetryService) private readonly retry: RetryService,
  ) {}

  @Roles("contador")
  @Get("accounts")
  @ApiOperation({ summary: "Chart of accounts ordered by code, with mapped roles and whether each account has lines" })
  accounts() {
    return this.chart.accounts();
  }

  @Roles("contador")
  @Post("accounts")
  @ApiOperation({ summary: "New account (409 codigo_existe)" })
  create(@Body(new SpanishZodPipe(createAccountBody)) body: CreateAccountBody, @CurrentUser() user?: AuthUser) {
    return this.chart.create(body, actorOf(user));
  }

  @Roles("contador")
  @Patch("accounts/:id")
  @ApiOperation({ summary: "Rename, (de)activate; code and kind immutable once used (409 cuenta_usada, cuenta_asignada)" })
  update(@Param("id") id: string, @Body(new SpanishZodPipe(updateAccountBody)) body: UpdateAccountBody, @CurrentUser() user?: AuthUser) {
    if (!UUID_PARAM.test(id)) throw fail.notFound("No encontramos esa cuenta.");
    return this.chart.update(id, body, actorOf(user));
  }

  @Roles("contador")
  @Get("roles")
  @ApiOperation({ summary: "The 22 posting concepts and their accounts" })
  roles() {
    return this.chart.roles();
  }

  @Roles("contador")
  @Put("roles/:role")
  @ApiOperation({ summary: "Map a concept to an account (null unmaps); pending documents are retried after the commit" })
  async setRole(@Param("role") role: string, @Body(new SpanishZodPipe(setRoleBody)) body: SetRoleBody, @CurrentUser() user?: AuthUser) {
    const row = await this.chart.setRole(role, body.accountId, actorOf(user));
    await this.retry.retryPending();
    return row;
  }
}
