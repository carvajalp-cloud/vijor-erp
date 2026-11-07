import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule, FACTURACION_TRUST_PROXY } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: {
    title: "Vijor — facturacion",
    description: "Billing: subscriptions from the signed snapshot, invoices with e-invoicing (PAC), charges, dunning, suspension, credit notes and refunds. Phase 4.",
  },
  trustProxy: FACTURACION_TRUST_PROXY,
});
