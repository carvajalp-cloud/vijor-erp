import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: { title: "Vijor — ventas", description: "Leads, pipeline, quoter, contracts and the free pre-sale visit. Phase 1: leads + visit booking." },
});
