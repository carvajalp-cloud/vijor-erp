import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { bootstrapService, loadEnv } from "@vijor/service-kit";
import request from "supertest";
import { afterAll, beforeAll, describe, it } from "vitest";

process.env["SERVICE_NAME"] ??= "contabilidad";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["DATABASE_URL"] ??= "postgresql://contabilidad:contabilidad_dev_password@localhost:5432/vijor_contabilidad";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
});
afterAll(async () => app?.close());

describe("contabilidad", () => {
  it("is healthy and answers ping", async () => {
    await request(app.getHttpServer()).get("/health/ready").expect(200);
    await request(app.getHttpServer()).get("/api/v1/ping").expect(200, { module: "contabilidad", ok: true });
  });
});
