import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: { title: "Vijor — mesa", description: "Help desk: single ticket queue, SLA clock, technician agenda and visits. Phase 1: agenda." },
});
