import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: { title: "Vijor — notificaciones", description: "WhatsApp Cloud API (two-way), transactional email, templates and the message log." },
});
