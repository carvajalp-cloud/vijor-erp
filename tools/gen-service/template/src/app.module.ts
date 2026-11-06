import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceKitModule, loadEnv } from "@vijor/service-kit";

import { PingController } from "./http/ping.controller.js";
import * as schema from "./infrastructure/db/index.js";

export const env = loadEnv();

@Module({
  imports: [ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) })],
  controllers: [PingController],
  providers: [],
})
export class AppModule {}
