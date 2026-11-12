import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: {
    title: "Vijor — integraciones",
    description: "Integraciones (Phase 8, ADR-0016): Vijor NetOps webhook in, customer snapshots out, controls for the content-flag locks.",
  },
});
