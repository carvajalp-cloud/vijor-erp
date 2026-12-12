import "reflect-metadata";
import { fileURLToPath } from "node:url";

import type { INestApplication } from "@nestjs/common";
import { bootstrapService, loadEnv } from "@vijor/service-kit";
import request from "supertest";
import { afterAll, beforeAll, describe, it } from "vitest";

// The service .env (127.0.0.1:5433 on the dev PC; 5432 belongs to another project there). Variables already set win.
try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  // no .env (CI): the defaults below apply
}
process.env["SERVICE_NAME"] ??= "integraciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["DATABASE_URL"] ??= "postgresql://integraciones:integraciones_dev_password@localhost:5432/vijor_integraciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
});
afterAll(async () => app?.close());

describe("integraciones", () => {
  it("is healthy and answers ping", async () => {
    await request(app.getHttpServer()).get("/health/ready").expect(200);
    await request(app.getHttpServer()).get("/api/v1/ping").expect(200, { module: "integraciones", ok: true });
  });
});
