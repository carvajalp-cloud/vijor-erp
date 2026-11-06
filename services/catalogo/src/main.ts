import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

// Telemetry first: auto-instrumentation must patch http/pg before Nest loads them.
const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: { title: "Vijor — catálogo", description: "Plans, prices, add-ons, promotions, discount rules and content flags." },
});
