import { Body, Controller, HttpCode, Inject, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Roles, ZodValidationPipe } from "@vijor/service-kit";

import { SweepService } from "../application/sweep.service.js";

import { emptyBody, orEmpty } from "./dto.js";

/** `POST /jobs/billing/run` (admin): the sweep now, every account except the dev holds (§8). */
@ApiTags("facturacion · tareas")
@Controller("jobs")
export class JobsController {
  constructor(@Inject(SweepService) private readonly sweep: SweepService) {}

  @Roles("admin")
  @Post("billing/run")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the billing sweep now" })
  run(@Body(new ZodValidationPipe(orEmpty(emptyBody))) _body: unknown) {
    return this.sweep.run(new Date(), {});
  }
}
