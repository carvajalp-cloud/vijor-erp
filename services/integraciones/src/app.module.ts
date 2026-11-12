import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { DB, type Database, ENV, LOGGER, type Logger, ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { AccessService } from "./application/access.service.js";
import { ControlsService } from "./application/controls.service.js";
import { CustomerSyncService } from "./application/customer-sync.service.js";
import { StatusService } from "./application/status.service.js";
import { TicketsBridge } from "./application/tickets.bridge.js";
import { UsageService } from "./application/usage.service.js";
import { WebhookService } from "./application/webhook.service.js";
import { ClientesConsumer } from "./events/clientes.consumer.js";
import { IntegracionesJobs } from "./events/integraciones.jobs.js";
import { DevController } from "./http/dev.controller.js";
import { IntegracionesController } from "./http/integraciones.controller.js";
import { PayloadTooLargeHandler } from "./http/payload-too-large.js";
import { PingController } from "./http/ping.controller.js";
import { WebhooksController } from "./http/webhooks.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { type IntegracionesEnv, assertIntegracionesEnv, integracionesEnvSchema, integracionesEnvWarnings } from "./infrastructure/env.js";
import { NETOPS_CLIENT, type NetopsClient } from "./infrastructure/netops.client.js";
import { RealNetopsClient } from "./infrastructure/real-netops.client.js";
import { SimulatedNetopsClient } from "./infrastructure/simulated-netops.client.js";

export const env = loadEnv(integracionesEnvSchema);
// CONTRACT §11 boot guards: real mode needs URL + token; no default webhook secret in real mode, staging or prod.
assertIntegracionesEnv(env);

/** `NETOPS_MODE` picks the adapter (D15); only `real-netops.client.ts` knows the NetOps HTTP API. */
function netopsClientFactory(e: IntegracionesEnv, log: Logger, db: Database<typeof schema>): NetopsClient {
  for (const w of integracionesEnvWarnings(e)) log.warn(w);
  if (e.NETOPS_MODE === "real" && e.NETOPS_API_URL && e.NETOPS_API_TOKEN) {
    return new RealNetopsClient({ baseUrl: e.NETOPS_API_URL, token: e.NETOPS_API_TOKEN, timeoutMs: e.NETOPS_HTTP_TIMEOUT_MS });
  }
  return new SimulatedNetopsClient(db, log, e.ENV_NAME);
}

@Module({
  imports: [ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) })],
  controllers: [WebhooksController, IntegracionesController, DevController, PingController],
  providers: [
    { provide: NETOPS_CLIENT, useFactory: netopsClientFactory, inject: [ENV, LOGGER, DB] },
    CustomerSyncService,
    ControlsService,
    TicketsBridge,
    UsageService,
    AccessService,
    WebhookService,
    StatusService,
    IntegracionesJobs,
    ClientesConsumer,
    PayloadTooLargeHandler,
  ],
})
export class AppModule {}
