import { Body, Controller, Get, Inject, Param, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { AddonsService } from "../application/addons.service.js";
import { PlansService } from "../application/plans.service.js";
import { ProductsService } from "../application/products.service.js";

import {
  addonCodeParam,
  flagKeyParam,
  planCodeParam,
  productCategoryQuery,
  productSlugParam,
  setFlagBody,
  upsertAddonBody,
  type UpsertAddonBody,
  upsertPlanBody,
  type UpsertPlanBody,
  upsertProductBody,
  type UpsertProductBody,
} from "./dto.js";

@ApiTags("catalogo")
@Controller()
export class CatalogoController {
  constructor(
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(ProductsService) private readonly products: ProductsService,
    @Inject(AddonsService) private readonly addons: AddonsService,
  ) {}

  @Public()
  @Get("products")
  @ApiOperation({ summary: "Equipment catalogue for /catalogo — no public prices, every item is 'Solicitar cotización'" })
  listProducts(@Query("category", new ZodValidationPipe(productCategoryQuery)) category: string | undefined) {
    return this.products.list(category);
  }

  @Public()
  @Get("products/:slug")
  getProduct(@Param("slug", new ZodValidationPipe(productSlugParam)) slug: string) {
    return this.products.get(slug);
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Put("products/:slug")
  upsertProduct(
    @Param("slug", new ZodValidationPipe(productSlugParam)) slug: string,
    @Body(new ZodValidationPipe(upsertProductBody)) body: UpsertProductBody,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    const { description, specs, imageKey, sortOrder, ...rest } = body;
    return this.products.upsert(
      slug,
      {
        ...rest,
        ...(description !== undefined ? { description } : {}),
        ...(specs !== undefined ? { specs } : {}),
        ...(imageKey !== undefined ? { imageKey } : {}),
        ...(sortOrder !== undefined ? { sortOrder } : {}),
      },
      user,
    );
  }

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
    const { effectiveFrom, itbmsRate, description, ...rest } = body;
    return this.plans.upsertPlan(
      code,
      {
        ...rest,
        ...(itbmsRate !== undefined ? { itbmsRate } : {}),
        ...(effectiveFrom !== undefined ? { effectiveFrom } : {}),
        ...(description !== undefined ? { description } : {}),
      },
      user,
    );
  }

  @Public()
  @Get("addons")
  @ApiOperation({ summary: "Active add-ons with the price in force and their billing (mensual | unico) — public: the site and the quoter read this" })
  listAddons() {
    return this.addons.listAddons();
  }

  @ApiBearerAuth()
  @Roles("admin")
  @Put("addons/:code")
  @ApiOperation({ summary: "Create or update an add-on; a price change opens a new price version from now and emits catalogo.addon.actualizado" })
  upsertAddon(
    @Param("code", new ZodValidationPipe(addonCodeParam)) code: string,
    @Body(new ZodValidationPipe(upsertAddonBody)) body: UpsertAddonBody,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.addons.upsertAddon(code, body, user);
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
