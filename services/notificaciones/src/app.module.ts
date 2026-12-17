import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceExtrasModule, ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { AccountingNotifier } from "./application/accounting.notifier.js";
import { AgentService } from "./application/agent.service.js";
import { BillingNotifier } from "./application/billing.notifier.js";
import { EmailInbox } from "./application/email-inbox.service.js";
import { HelpdeskNotifier } from "./application/helpdesk.notifier.js";
import { MarketingNotifier } from "./application/marketing.notifier.js";
import { NotifyService } from "./application/notify.service.js";
import { OpsAlertsService } from "./application/ops-alerts.service.js";
import { ReportNotifier } from "./application/report.notifier.js";
import { TerminationNotifier } from "./application/termination.notifier.js";
import { Consumers } from "./events/consumers.js";
import { ContabilidadConsumer } from "./events/contabilidad.consumer.js";
import { FacturacionConsumer } from "./events/facturacion.consumer.js";
import { MercadeoConsumer } from "./events/mercadeo.consumer.js";
import { ReportesConsumer } from "./events/reportes.consumer.js";
import { MessagesController } from "./http/messages.controller.js";
import { OpsAlertsController } from "./http/ops-alerts.controller.js";
import { WebhooksController } from "./http/webhooks.controller.js";
import { EmailAdapter, WhatsappAdapter, notificacionesEnvSchema } from "./infrastructure/adapters.js";
import { AgentModel } from "./infrastructure/agent-model.js";
import * as schema from "./infrastructure/db/index.js";
import { GraphMail } from "./infrastructure/graph-mail.js";
import { NotifMetrics } from "./infrastructure/metrics.js";

export const env = loadEnv({ ...notificacionesEnvSchema });
if ((env.WHATSAPP_MODE === "simulated" || env.EMAIL_MODE === "simulated") && env.ENV_NAME !== "dev" && env.ENV_NAME !== "test" && env.ENV_NAME !== "staging") {
  throw new Error("simulated adapters are not allowed in prod");
}

@Module({
  imports: [ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) }), ServiceExtrasModule.with({ jobs: true, storage: true, pdf: true })],
  controllers: [WebhooksController, MessagesController, OpsAlertsController],
  providers: [
    TerminationNotifier,
    WhatsappAdapter,
    GraphMail,
    EmailAdapter,
    EmailInbox,
    NotifyService,
    HelpdeskNotifier,
    BillingNotifier,
    ReportNotifier,
    MarketingNotifier,
    AccountingNotifier,
    Consumers,
    FacturacionConsumer,
    ReportesConsumer,
    MercadeoConsumer,
    ContabilidadConsumer,
    OpsAlertsService,
    NotifMetrics,
    AgentModel,
    AgentService,
  ],
})
export class AppModule {}
