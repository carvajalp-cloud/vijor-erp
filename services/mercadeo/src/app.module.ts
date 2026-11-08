import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { AttributionService } from "./application/attribution.service.js";
import { CampaignsService } from "./application/campaigns.service.js";
import { ConsentService } from "./application/consent.service.js";
import { ContactPointsService } from "./application/contact-points.service.js";
import { EnrollmentsService } from "./application/enrollments.service.js";
import { LagService } from "./application/lag.service.js";
import { ReadModelsService } from "./application/read-models.service.js";
import { SendsService } from "./application/sends.service.js";
import { SequencesSeed } from "./application/sequences.seed.js";
import { SequencesService } from "./application/sequences.service.js";
import { SettingsService } from "./application/settings.service.js";
import { SweepService } from "./application/sweep.service.js";
import { ClientesConsumer } from "./events/clientes.consumer.js";
import { FacturacionConsumer } from "./events/facturacion.consumer.js";
import { NotificacionesConsumer } from "./events/notificaciones.consumer.js";
import { VentasConsumer } from "./events/ventas.consumer.js";
import { AttributionController } from "./http/attribution.controller.js";
import { CampaignsController } from "./http/campaigns.controller.js";
import { ContactPointsController } from "./http/contact-points.controller.js";
import { DevController } from "./http/dev.controller.js";
import { PingController } from "./http/ping.controller.js";
import { PublicController } from "./http/public.controller.js";
import { SequencesController } from "./http/sequences.controller.js";
import { StatusController } from "./http/status.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { type MercadeoEnv, mercadeoEnvShape } from "./infrastructure/env.js";

/** CONTRACT §15: the kit's base env + mercadeo's shape. */
export const env: MercadeoEnv = loadEnv({ ...mercadeoEnvShape });

@Module({
  imports: [ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) })],
  controllers: [
    StatusController,
    AttributionController,
    CampaignsController,
    SequencesController,
    ContactPointsController,
    PublicController,
    DevController,
    PingController,
  ],
  providers: [
    SettingsService,
    SequencesSeed,
    LagService,
    ContactPointsService,
    EnrollmentsService,
    SendsService,
    ConsentService,
    ReadModelsService,
    CampaignsService,
    SequencesService,
    SweepService,
    AttributionService,
    VentasConsumer,
    ClientesConsumer,
    FacturacionConsumer,
    NotificacionesConsumer,
  ],
})
export class AppModule {}
