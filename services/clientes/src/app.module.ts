import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceExtrasModule, ServiceKitModule, keycloakAdminEnvSchema, loadEnv } from "@vijor/service-kit";

import { AccountsService } from "./application/accounts.service.js";
import { FacturacionConsumer } from "./events/facturacion.consumer.js";
import { MonitoreoConsumer } from "./events/monitoreo.consumer.js";
import { VentasConsumer } from "./events/ventas.consumer.js";
import { AccountsController } from "./http/accounts.controller.js";
import * as schema from "./infrastructure/db/index.js";

export const env = loadEnv({ ...keycloakAdminEnvSchema });
if (env.KEYCLOAK_ADMIN_MODE === "simulated" && env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") {
  throw new Error("KEYCLOAK_ADMIN_MODE=simulated is only allowed in dev/test");
}

@Module({
  imports: [
    ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) }),
    ServiceExtrasModule.with({ jobs: true, keycloakAdmin: true }),
  ],
  controllers: [AccountsController],
  providers: [AccountsService, VentasConsumer, MonitoreoConsumer, FacturacionConsumer],
})
export class AppModule {}
