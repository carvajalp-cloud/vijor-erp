import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: {
    title: "Vijor — contabilidad",
    description:
      "Automatic double-entry journal fed only by facturacion events (roles → configurable chart), periods with close/lock and reversal-only corrections, and CSV exports for the accountant. Phase 6.",
  },
});
