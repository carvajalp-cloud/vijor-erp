import { Body, Controller, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, ENV, Roles } from "@vijor/service-kit";

import { PeriodsService } from "../application/periods.service.js";
import { type ContaEnv, actorOf, fail, periodParam } from "../application/support.js";
import { isDevEnv } from "../infrastructure/env.js";

import { type CloseBody, type ReopenBody, SpanishZodPipe, closeBody, reopenBody } from "./dto.js";

/** Periods (D9–D11): list, close (admin, contador) and reopen (admin only, with a reason). */
@ApiTags("contabilidad · períodos")
@Controller()
export class PeriodsController {
  constructor(
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(PeriodsService) private readonly periods: PeriodsService,
  ) {}

  @Roles("contador")
  @Get("periods")
  @ApiOperation({ summary: "Periods with entries, rows or pending documents, newest first" })
  list() {
    return this.periods.list();
  }

  @Roles("contador")
  @Post("periods/:period/close")
  @HttpCode(200)
  @ApiOperation({ summary: "Close a month (409 periodo_en_curso, documentos_pendientes, datos_en_camino, ya_cerrado); `at` only in dev|test" })
  close(@Param("period") period: string, @Body(new SpanishZodPipe(closeBody)) body: CloseBody, @CurrentUser() user?: AuthUser) {
    periodParam(period);
    if (body.at !== undefined && !isDevEnv(this.env.ENV_NAME)) throw fail.badRequest("solo_desarrollo");
    return this.periods.close(period, actorOf(user), body.at ? new Date(body.at) : undefined);
  }

  @Roles("admin")
  @Post("periods/:period/reopen")
  @HttpCode(200)
  @ApiOperation({ summary: "Reopen a closed month (admin, reason ≥ 10; 409 ya_abierto)" })
  reopen(@Param("period") period: string, @Body(new SpanishZodPipe(reopenBody)) body: ReopenBody, @CurrentUser() user?: AuthUser) {
    periodParam(period);
    return this.periods.reopen(period, body.reason, actorOf(user));
  }
}
