import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, it } from "vitest";

import { bootRep } from "./support.js";

let app: INestApplication;
beforeAll(async () => {
  ({ app } = await bootRep());
});
afterAll(async () => app?.close());

describe("reportes", () => {
  it("is healthy and answers ping", async () => {
    await request(app.getHttpServer()).get("/health/ready").expect(200);
    await request(app.getHttpServer()).get("/api/v1/ping").expect(200, { module: "reportes", ok: true });
  });
});
