import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { PlansService } from "./application/plans.service.js";
import { ProductsService } from "./application/products.service.js";
import { CatalogoController } from "./http/catalogo.controller.js";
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
  controllers: [CatalogoController],
  providers: [PlansService, ProductsService],
})
export class AppModule {}
