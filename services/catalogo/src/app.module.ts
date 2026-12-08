import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";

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

export const env = loadEnv();

@Module({
  imports: [
    ServiceKitModule.forRoot({
      env,
      schema,
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    }),
  ],
  controllers: [CatalogoController, AdminController, ServicesController],
  providers: [AddonsService, PlansService, ProductsService, PromotionsService, ServicesService, VentasConsumer],
})
export class AppModule {}
