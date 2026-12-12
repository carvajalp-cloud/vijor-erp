import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";
import { z } from "zod";

import { AddonsService } from "./application/addons.service.js";
import { PlansService } from "./application/plans.service.js";
import { ProductsService } from "./application/products.service.js";
import { PromotionsService } from "./application/promotions.service.js";
import { ServicesService } from "./application/services.service.js";
import { VentasConsumer } from "./events/ventas.consumer.js";
import { AdminController } from "./http/admin.controller.js";
import { CatalogoController } from "./http/catalogo.controller.js";
import { ServicesController } from "./http/services.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { SiteRebuildLoop } from "./infrastructure/site-rebuild.loop.js";

export const env = loadEnv({
  /** Phase 13: Workers Builds deploy hook of the public site (a secret URL). Unset = no automatic rebuild. */
  SITE_DEPLOY_HOOK_URL: z.string().optional(),
  /** Quiet time after the last catalogue change before the rebuild (several edits = one build). */
  SITE_DEPLOY_HOOK_QUIET_MS: z.coerce.number().int().min(10_000).default(120_000),
  /** Minimum time between two rebuilds. */
  SITE_DEPLOY_HOOK_MIN_INTERVAL_MS: z.coerce.number().int().min(60_000).default(300_000),
});

@Module({
  imports: [
    ServiceKitModule.forRoot({
      env,
      schema,
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    }),
  ],
  controllers: [CatalogoController, AdminController, ServicesController],
  providers: [AddonsService, PlansService, ProductsService, PromotionsService, ServicesService, VentasConsumer, SiteRebuildLoop],
})
export class AppModule {}
