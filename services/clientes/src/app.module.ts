import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { DB, type Database, LOGGER, type Logger, ServiceExtrasModule, ServiceKitModule, keycloakAdminEnvSchema, loadEnv } from "@vijor/service-kit";
import { z } from "zod";

import { AccountsService } from "./application/accounts.service.js";
import { FixturesService } from "./application/fixtures.service.js";
import { GRAPH_DIRECTORY, M365Service } from "./application/m365.service.js";
import { M365Sweep } from "./application/m365.sweep.js";
import { PortalService } from "./application/portal.service.js";
import { RenewalNoticesService } from "./application/renewal-notices.service.js";
import { RenewalsService } from "./application/renewals.service.js";
import { FacturacionConsumer } from "./events/facturacion.consumer.js";
import { IntegracionesConsumer } from "./events/integraciones.consumer.js";
import { VentasConsumer } from "./events/ventas.consumer.js";
import { AccountsController } from "./http/accounts.controller.js";
import { M365Controller } from "./http/m365.controller.js";
import { PortalController } from "./http/portal.controller.js";
import { RenewalsController } from "./http/renewals.controller.js";
import { StatusController } from "./http/status.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { buildGraph, graphEnvSchema, validateGraphEnv } from "./infrastructure/graph/index.js";

/** "true" | "false" (empty = false). */
const flag = z.preprocess((v) => (v === "" || v === undefined ? "false" : v), z.enum(["true", "false"])).transform((v) => v === "true");

// Phase 5 (§14, §19 M6): the Graph variables merge into the env shape here; main.ts keeps calling loadEnv() without extras.
export const env = loadEnv({
  ...keycloakAdminEnvSchema,
  ...graphEnvSchema.shape,
  M365_SWEEP_MS: z.coerce.number().int().positive().default(60_000),
  M365_SYNC_MS: z.coerce.number().int().positive().default(21_600_000),
  /** false until the portal enforces MFA (Phase 7, D27); the ERP keeps m365_administrado locked outside dev/test while false (§19 M7). */
  PORTAL_MFA_ENFORCED: flag,
});
if (env.KEYCLOAK_ADMIN_MODE === "simulated" && env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") {
  throw new Error("KEYCLOAK_ADMIN_MODE=simulated is only allowed in dev/test");
}
validateGraphEnv(env);

@Module({
  imports: [
    ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) }),
    ServiceExtrasModule.with({ jobs: true, keycloakAdmin: true }),
  ],
  controllers: [AccountsController, PortalController, M365Controller, StatusController, RenewalsController],
  providers: [
    RenewalNoticesService,
    RenewalsService,
    AccountsService,
    VentasConsumer,
    IntegracionesConsumer,
    FacturacionConsumer,
    {
      provide: GRAPH_DIRECTORY,
      inject: [DB, LOGGER],
      useFactory: (db: Database<typeof schema>, log: Logger) => buildGraph(env, db, log),
    },
    M365Service,
    M365Sweep,
    PortalService,
    FixturesService,
  ],
})
export class AppModule {}
