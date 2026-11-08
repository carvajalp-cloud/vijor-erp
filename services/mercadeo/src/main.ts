import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: {
    title: "Vijor — mercadeo",
    description:
      "Campaigns, follow-up sequences, consent per address and lead attribution (Phase 6). notificaciones is the only sender (simulated outside prod).",
  },
});
