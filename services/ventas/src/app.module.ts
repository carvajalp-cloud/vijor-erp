import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";
import { z } from "zod";

import { LeadsService } from "./application/leads.service.js";
import { MesaConsumer } from "./events/mesa.consumer.js";
import { LeadsController } from "./http/leads.controller.js";
import { PublicController } from "./http/public.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { TurnstileService } from "./infrastructure/turnstile.js";

export const env = loadEnv({
  TURNSTILE_SECRET: z.string().min(1).optional(),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(10),
});
if (!env.TURNSTILE_SECRET && env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") {
  throw new Error("TURNSTILE_SECRET is required outside dev/test (public forms)");
}

@Module({
  imports: [
    ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) }),
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: env.THROTTLE_LIMIT }] }),
  ],
  controllers: [PublicController, LeadsController],
  providers: [LeadsService, TurnstileService, MesaConsumer],
})
export class AppModule {}
