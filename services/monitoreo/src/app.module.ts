import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ENV, LOGGER, type Logger, ServiceExtrasModule, ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { AgentsService } from "./application/agents.service.js";
import { BackupsService } from "./application/backups.service.js";
import { DevicesService } from "./application/device-count.service.js";
import { LinksService } from "./application/links.service.js";
import { PortalService } from "./application/portal.service.js";
import { ReadModelService } from "./application/read-model.service.js";
import { RemoteAccessService } from "./application/remote-access.service.js";
import { RmmIngestService } from "./application/rmm-ingest.service.js";
import { StatusService } from "./application/status.service.js";
import { ClientesConsumer } from "./events/clientes.consumer.js";
import { MonitoreoJobs } from "./events/monitoreo.jobs.js";
import { DevController } from "./http/dev.controller.js";
import { JobsController } from "./http/jobs.controller.js";
import { MonitoringController } from "./http/monitoring.controller.js";
import { PortalController } from "./http/portal.controller.js";
import { WebhooksController } from "./http/webhooks.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { type MonitoreoEnv, assertMonitoreoEnv, monitoreoEnvSchema } from "./infrastructure/env.js";
import { Prober } from "./infrastructure/prober.js";
import { RMM_CLIENT, type RmmClient } from "./infrastructure/rmm.client.js";
import { SimulatedRmmClient } from "./infrastructure/simulated-rmm.client.js";
import { TacticalRmmClient } from "./infrastructure/tactical-rmm.client.js";

export const env = loadEnv(monitoreoEnvSchema);
// CONTRACT §4.6 guards: simulated RMM only outside prod, real mode needs URL + key, no default webhook secret.
assertMonitoreoEnv(env);

/** `RMM_MODE` picks the adapter; only `tactical-rmm.client.ts` knows the Tactical RMM API. */
function rmmClientFactory(e: MonitoreoEnv, log: Logger): RmmClient {
  if (e.RMM_MODE === "real" && e.RMM_BASE_URL && e.RMM_API_KEY) {
    return new TacticalRmmClient({ baseUrl: e.RMM_BASE_URL, apiKey: e.RMM_API_KEY, log });
  }
  return new SimulatedRmmClient();
}

@Module({
  imports: [
    ServiceKitModule.forRoot({
      env,
      schema,
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    }),
    ServiceExtrasModule.with({ jobs: true }),
  ],
  controllers: [WebhooksController, MonitoringController, JobsController, DevController, PortalController],
  providers: [
    Prober,
    { provide: RMM_CLIENT, useFactory: rmmClientFactory, inject: [ENV, LOGGER] },
    ReadModelService,
    BackupsService,
    AgentsService,
    DevicesService,
    LinksService,
    RemoteAccessService,
    RmmIngestService,
    PortalService,
    StatusService,
    ClientesConsumer,
    MonitoreoJobs,
  ],
})
export class AppModule {}
