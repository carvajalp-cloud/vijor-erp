import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { ChartSeed } from "./application/chart.seed.js";
import { ChartService } from "./application/chart.service.js";
import { CloseReminderService } from "./application/close-reminder.service.js";
import { CustomersService } from "./application/customers.service.js";
import { EntriesService } from "./application/entries.service.js";
import { ExpensesService } from "./application/expenses.service.js";
import { ExportsService } from "./application/exports.service.js";
import { LagService } from "./application/lag.service.js";
import { PeriodsService } from "./application/periods.service.js";
import { PostingService } from "./application/posting.service.js";
import { ReportsService } from "./application/reports.service.js";
import { RetryService } from "./application/retry.service.js";
import { SourceService } from "./application/source.service.js";
import { ClientesConsumer } from "./events/clientes.consumer.js";
import { FacturacionConsumer } from "./events/facturacion.consumer.js";
import { AccountsController } from "./http/accounts.controller.js";
import { DevController } from "./http/dev.controller.js";
import { EntriesController } from "./http/entries.controller.js";
import { ExpensesController } from "./http/expenses.controller.js";
import { ExportsController } from "./http/exports.controller.js";
import { PeriodsController } from "./http/periods.controller.js";
import { PingController } from "./http/ping.controller.js";
import { ReportsController } from "./http/reports.controller.js";
import { StatusController } from "./http/status.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { type ContabilidadEnv, contabilidadEnvShape } from "./infrastructure/env.js";

/** CONTRACT §15: the kit's base env + contabilidad's shape. */
export const env: ContabilidadEnv = loadEnv({ ...contabilidadEnvShape });

@Module({
  imports: [ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) })],
  controllers: [StatusController, AccountsController, EntriesController, PeriodsController, ReportsController, ExportsController, ExpensesController, DevController, PingController],
  providers: [
    CloseReminderService,
    ExpensesService,
    ChartSeed,
    ChartService,
    CustomersService,
    LagService,
    PostingService,
    SourceService,
    RetryService,
    EntriesService,
    PeriodsService,
    ReportsService,
    ExportsService,
    // clientes first (F1 step 5): registration order; the kit starts both durables together (deviation, see the consumer)
    ClientesConsumer,
    FacturacionConsumer,
  ],
})
export class AppModule {}
