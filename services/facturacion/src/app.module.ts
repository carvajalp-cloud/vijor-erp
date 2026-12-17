import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceExtrasModule, ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { CarrierCreditsService } from "./application/carrier-credits.service.js";
import { DunningService } from "./application/dunning.service.js";
import { FixturesService } from "./application/fixtures.service.js";
import { InstallWaitService } from "./application/install-wait.service.js";
import { InvoicingService } from "./application/invoicing.service.js";
import { MethodsService } from "./application/methods.service.js";
import { PacService } from "./application/pac.service.js";
import { PaymentsService } from "./application/payments.service.js";
import { PortalService } from "./application/portal.service.js";
import { ReadModelService } from "./application/read-model.service.js";
import { SettingsService } from "./application/settings.service.js";
import { SlaService } from "./application/sla.service.js";
import { SubscriptionsService } from "./application/subscriptions.service.js";
import type { FacturacionEnv } from "./application/support.js";
import { SweepService } from "./application/sweep.service.js";
import { TerminationService } from "./application/termination.service.js";
import { UsageService } from "./application/usage.service.js";
import { ViewsService } from "./application/views.js";
import { CatalogoConsumer } from "./events/catalogo.consumer.js";
import { ClientesConsumer } from "./events/clientes.consumer.js";
import { MesaConsumer } from "./events/mesa.consumer.js";
import { NotificacionesConsumer } from "./events/notificaciones.consumer.js";
import { VentasConsumer } from "./events/ventas.consumer.js";
import { BillingController } from "./http/billing.controller.js";
import { DevController } from "./http/dev.controller.js";
import { JobsController } from "./http/jobs.controller.js";
import { PortalController } from "./http/portal.controller.js";
import { PublicController } from "./http/public.controller.js";
import { WebhooksController } from "./http/webhooks.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { facturacionEnvShape, validateBillingEnv } from "./infrastructure/env.js";
import { BillingMetrics } from "./infrastructure/metrics.js";
import { ELECTRONIC_INVOICE_PROVIDER, buildPac } from "./infrastructure/pac/index.js";
import { PAYMENT_GATEWAYS, buildGateways } from "./infrastructure/payments/index.js";

/** CONTRACT §12: the kit's base env + facturacion's shape (which spreads the kit's storage and PDF shapes). */
export const env: FacturacionEnv = loadEnv({ ...facturacionEnvShape });
validateBillingEnv(env);

/** apps/web forwards the client IP (consent evidence); trust the internal hops like ventas (A1 D35). */
export const FACTURACION_TRUST_PROXY = "loopback, linklocal, uniquelocal";

@Module({
  imports: [
    ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) }),
    ServiceExtrasModule.with({ storage: true, pdf: true }),
  ],
  controllers: [BillingController, PortalController, PublicController, WebhooksController, DevController, JobsController],
  providers: [
    InstallWaitService,
    { provide: PAYMENT_GATEWAYS, useFactory: () => buildGateways(env) },
    { provide: ELECTRONIC_INVOICE_PROVIDER, useFactory: () => buildPac(env) },
    SettingsService,
    ReadModelService,
    MethodsService,
    SubscriptionsService,
    UsageService,
    SlaService,
    InvoicingService,
    DunningService,
    PaymentsService,
    PacService,
    TerminationService,
    CarrierCreditsService,
    ViewsService,
    PortalService,
    SweepService,
    BillingMetrics,
    FixturesService,
    ClientesConsumer,
    MesaConsumer,
    VentasConsumer,
    CatalogoConsumer,
    NotificacionesConsumer,
  ],
})
export class AppModule {}
