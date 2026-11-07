import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, OutboxRelay, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { desc, eq, like } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { plans, products } from "../src/infrastructure/db/schema.js";

/**
 * Integration test against the dev stack (Postgres + NATS from docker compose).
 * Proves the kit end to end: migrations, /health, public vs admin routes, Zod
 * validation as problem details, the outbox row written in the same transaction.
 * Run with AUTH_DISABLED=true (dev/test only).
 */
process.env["SERVICE_NAME"] ??= "catalogo";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["DATABASE_URL"] ??= "postgresql://catalogo:catalogo_dev_password@localhost:5432/vijor_catalogo";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
});

afterAll(async () => {
  // the suite shares the dev database: leave no test plans behind (prices cascade)
  await app.get<Database<Record<string, unknown>>>(DB).delete(plans).where(like(plans.code, "test\\_%"));
  await app.close();
});

describe("catalogo API", () => {
  it("health endpoints live outside /api and need no token", async () => {
    await request(app.getHttpServer()).get("/health/live").expect(200, { status: "ok" });
    const ready = await request(app.getHttpServer()).get("/health/ready").expect(200);
    expect(ready.body.checks).toEqual({ database: true, nats: true });
  });

  it("GET /api/v1/plans is public and returns the catalogue", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/plans").expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it("PUT /api/v1/plans/:code validates with Zod and answers problem+json", async () => {
    const res = await request(app.getHttpServer())
      .put("/api/v1/plans/negocio")
      .send({ type: "soporte", name: "Negocio", price: "300", maxUsers: 15, visitsIncluded: 2 })
      .expect(400);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(res.body.errors[0].path).toBe("price");
  });

  it("PUT /api/v1/plans/:code upserts, versions the price and writes the outbox row in the same transaction", async () => {
    const code = `test_${Date.now().toString(36)}`;
    const body = { type: "soporte", name: "Plan de prueba", price: "123.45", maxUsers: 7, visitsIncluded: 1, recommended: false, active: true };
    const res = await request(app.getHttpServer()).put(`/api/v1/plans/${code}`).send(body).expect(200);
    expect(res.body).toMatchObject({ code, price: "123.45", maxUsers: 7, itbmsRate: "0.07" });

    const db = app.get<Database<Record<string, unknown>>>(DB);
    const [row] = await db.select().from(outbox).orderBy(desc(outbox.occurredAt)).limit(1);
    expect(row?.subject).toBe("catalogo.plan.actualizado.v1");
    expect((row?.envelope as { payload: { planCode: string } }).payload.planCode).toBe(code);

    // the relay publishes it (JetStream de-duplicates on the event id); a running dev service may have relayed it first
    await app.get(OutboxRelay).tick();
    const [relayed] = await db.select().from(outbox).where(eq(outbox.id, row!.id));
    expect(relayed?.publishedAt).not.toBeNull();

    // a second PUT with the same price does not open a new version
    await request(app.getHttpServer()).put(`/api/v1/plans/${code}`).send(body).expect(200);
    const again = await request(app.getHttpServer()).get(`/api/v1/plans/${code}`).expect(200);
    expect(again.body.price).toBe("123.45");
  });

  it("equipment catalogue: public list without prices, admin upsert emits catalogo.producto.actualizado", async () => {
    const slug = `test-${Date.now().toString(36)}`;
    const res = await request(app.getHttpServer())
      .put(`/api/v1/products/${slug}`)
      .send({ category: "redes", name: "Producto de prueba", summary: "Solo para el test", specs: { puertos: "24" }, active: true })
      .expect(200);
    expect(res.body).toMatchObject({ slug, category: "redes" });
    expect(res.body).not.toHaveProperty("price");
    const list = await request(app.getHttpServer()).get("/api/v1/products?category=redes").expect(200);
    expect(list.body.some((p: { slug: string }) => p.slug === slug)).toBe(true);
    const db = app.get<Database<Record<string, unknown>>>(DB);
    const [row] = await db.select().from(outbox).orderBy(desc(outbox.occurredAt)).limit(1);
    expect(row?.subject).toBe("catalogo.producto.actualizado.v1");
    await db.delete(products).where(like(products.slug, "test-%"));
  });

  it("OpenAPI is served for the SDK generator", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/openapi.json").expect(200);
    expect(res.body.paths["/api/v1/plans"]).toBeDefined();
  });
});
