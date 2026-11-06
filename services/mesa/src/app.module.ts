import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";
import { z } from "zod";

import { AgendaService } from "./application/agenda.service.js";
import { VentasConsumer } from "./events/ventas.consumer.js";
import { AgendaController } from "./http/agenda.controller.js";
import * as schema from "./infrastructure/db/index.js";

export const envSchema = { MESA_DEFAULT_TECHNICIAN: z.string().min(1).default("Técnico Vijor") };
export const env = loadEnv(envSchema);

@Module({
  imports: [ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) })],
  controllers: [AgendaController],
  providers: [AgendaService, VentasConsumer],
})
export class AppModule {}
