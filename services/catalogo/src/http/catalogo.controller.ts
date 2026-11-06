import { Body, Controller, Get, Inject, Param, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { PlansService } from "../application/plans.service.js";

import { flagKeyParam, planCodeParam, setFlagBody, upsertPlanBody, type UpsertPlanBody } from "./dto.js";

@ApiTags("catalogo")
@Controller()
export class CatalogoController {
  constructor(@Inject(PlansService) private readonly plans: PlansService) {}

  @Public()
  @Get("plans")
  @ApiOperation({ summary: "Active plans with the price in force (public: the site reads this)" })
  listPlans() {
    return this.plans.listPlans();
  }

  @Public()
  @Get("plans/:code")
  getPlan(@Param("code", new ZodValidationPipe(planCodeParam)) code: string) {
    return this.plans.getPlan(code);
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Put("plans/:code")
  @ApiOperation({ summary: "Create or update a plan; a price change opens a new price version and emits catalogo.plan.actualizado" })
  upsertPlan(
    @Param("code", new ZodValidationPipe(planCodeParam)) code: string,
    @Body(new ZodValidationPipe(upsertPlanBody)) body: UpsertPlanBody,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    const { effectiveFrom, itbmsRate, ...rest } = body;
    return this.plans.upsertPlan(
      code,
      { ...rest, ...(itbmsRate !== undefined ? { itbmsRate } : {}), ...(effectiveFrom !== undefined ? { effectiveFrom } : {}) },
      user,
    );
  }

  @Public()
  @Get("promotions")
  listPromotions() {
    return this.plans.listPromotions();
  }

  @Public()
  @Get("flags")
  @ApiOperation({ summary: "Content flags — the golden rule: the site shows a promise only when implemented" })
  listFlags() {
    return this.plans.listFlags();
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Put("flags/:key")
  setFlag(
    @Param("key", new ZodValidationPipe(flagKeyParam)) key: string,
    @Body(new ZodValidationPipe(setFlagBody)) body: { implemented: boolean },
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.plans.setFlag(key, body.implemented, user);
  }
}
