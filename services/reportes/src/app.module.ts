import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceExtrasModule, ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { AccessLogService } from "./application/access-log.service.js";
import { DirectAccessSink } from "./application/direct-access.sink.js";
import { LagService } from "./application/lag.service.js";
import { ReadModelsService } from "./application/read-models.service.js";
import { ReportsService } from "./application/reports.service.js";
import { SettingsService } from "./application/settings.service.js";
import { SweepService } from "./application/sweep.service.js";
import { ClientesConsumer } from "./events/clientes.consumer.js";
import { FacturacionConsumer } from "./events/facturacion.consumer.js";
import { IntegracionesConsumer } from "./events/integraciones.consumer.js";
import { MesaConsumer } from "./events/mesa.consumer.js";
import { NotificacionesConsumer } from "./events/notificaciones.consumer.js";
import { DevController } from "./http/dev.controller.js";
import { PingController } from "./http/ping.controller.js";
import { PortalController } from "./http/portal.controller.js";
import { PublicController } from "./http/public.controller.js";
import { StaffController } from "./http/staff.controller.js";
import { StatusController } from "./http/status.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { type ReportesEnv, reportesEnvShape } from "./infrastructure/env.js";
import { ReportsMetrics } from "./infrastructure/metrics.js";

/** CONTRACT §14: the kit's base env + reportes' shape (which spreads the kit's storage and PDF shapes). */
export const env: ReportesEnv = loadEnv({ ...reportesEnvShape });

@Module({
  imports: [
    // D14: reportes' own `@CustomerData` accesses go straight into `access_log` (no event).
    ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)), accessSink: DirectAccessSink }),
    ServiceExtrasModule.with({ storage: true, pdf: true }),
  ],
  controllers: [StatusController, PortalController, StaffController, PublicController, DevController, PingController],
  providers: [
    SettingsService,
    ReadModelsService,
    AccessLogService,
    LagService,
    ReportsService,
    SweepService,
    ReportsMetrics,
    ClientesConsumer,
    MesaConsumer,
    IntegracionesConsumer,
    FacturacionConsumer,
    NotificacionesConsumer,
  ],
})
export class AppModule {}
