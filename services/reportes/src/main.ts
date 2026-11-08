import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: {
    title: "Vijor — reportes",
    description: "Monthly report (previous Panamá month, day 1 08:00, PDF in Garage, WhatsApp + e-mail through notificaciones) and the customer access log. Phase 5.",
  },
});
