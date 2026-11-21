import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, OutboxRelay, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, isNull, like } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addonPrices, addons, plans, products } from "../src/infrastructure/db/schema.js";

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

const testStart = new Date();
let app: INestApplication;

/** This run's outbox rows of one subject whose payload matches (C10: by subject and payload, never "the last row"). */
const rowsOf = async (subject: string, match: (p: Record<string, unknown>) => boolean) =>
  (await app.get<Database<Record<string, unknown>>>(DB).select().from(outbox).where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart)))).filter((r) =>
    match((r.envelope as { payload: Record<string, unknown> }).payload),
  );

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
});

afterAll(async () => {
  const db = app.get<Database<Record<string, unknown>>>(DB);
  // N31: nothing else this run wrote leaves through the relay when the service restarts
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  // the suite shares the dev database: leave no test plans or add-ons behind (price versions cascade)
  await db.delete(plans).where(like(plans.code, "test\\_%"));
  await db.delete(addons).where(like(addons.code, "test\\_%"));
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
      .send({ type: "soporte", name: "Negocio", price: "375", maxUsers: 15, visitsIncluded: 1 })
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
    const written = await rowsOf("catalogo.plan.actualizado.v1", (p) => p["planCode"] === code);
    expect(written).toHaveLength(1);
    const row = written[0];

    // the relay publishes it (JetStream de-duplicates on the event id); a running dev service may have relayed it first
    await app.get(OutboxRelay).tick();
    const [relayed] = await db.select().from(outbox).where(eq(outbox.id, row!.id));
    expect(relayed?.publishedAt).not.toBeNull();

    // a second PUT with the same price does not open a new version
    await request(app.getHttpServer()).put(`/api/v1/plans/${code}`).send(body).expect(200);
    const again = await request(app.getHttpServer()).get(`/api/v1/plans/${code}`).expect(200);
    expect(again.body.price).toBe("123.45");

    // N31: the relayed TEST plan must not stay active in the consumers (ventas lists active plans in the ERP quoter);
    // one tick per change keeps the stream order, so the deactivation is the last event ventas applies
    await app.get(OutboxRelay).tick();
    await request(app.getHttpServer()).put(`/api/v1/plans/${code}`).send({ ...body, active: false }).expect(200);
    expect((await rowsOf("catalogo.plan.actualizado.v1", (p) => p["planCode"] === code && p["active"] === false)).length).toBe(1);
    await app.get(OutboxRelay).tick();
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
    expect(await rowsOf("catalogo.producto.actualizado.v1", (p) => p["slug"] === slug)).toHaveLength(1);
    await db.delete(products).where(like(products.slug, "test-%"));
  });

  it("OpenAPI is served for the SDK generator", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/openapi.json").expect(200);
    expect(res.body.paths["/api/v1/plans"]).toBeDefined();
    expect(res.body.paths["/api/v1/addons"]).toBeDefined();
    expect(res.body.paths["/api/v1/addons/{code}"]).toBeDefined();
  });
});

/**
 * Amendment A1 (CONTRACT A1 §2.7): versioned add-on prices with billing, plan description.
 * The test add-on is never relayed (the running service is stopped and afterAll marks the rows published),
 * so it never reaches ventas' read model; afterAll deletes it.
 */
describe("A1 add-ons and plan description", () => {
  const addonCode = `test_extra_${Date.now().toString(36)}`;
  const versionsOf = async (code: string) => {
    const db = app.get<Database<Record<string, unknown>>>(DB);
    const [row] = await db.select().from(addons).where(eq(addons.code, code));
    const versions = row ? await db.select().from(addonPrices).where(eq(addonPrices.addonId, row.id)) : [];
    return { row, versions: versions.sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime()) };
  };

  it("A1-1 PUT /addons/:code creates a one-time add-on, GET /addons lists it, the outbox row carries billing", async () => {
    const res = await request(app.getHttpServer())
      .put(`/api/v1/addons/${addonCode}`)
      .send({ name: "TEST Visita", price: "40.00", billing: "unico" })
      .expect(200);
    expect(res.body).toEqual({ code: addonCode, name: "TEST Visita", price: "40.00", currency: "USD", billing: "unico", active: true, pricing: "lista" });

    const list = await request(app.getHttpServer()).get("/api/v1/addons").expect(200);
    expect(list.body.find((a: { code: string }) => a.code === addonCode)).toMatchObject({ price: "40.00", billing: "unico" });

    const written = await rowsOf(
      "catalogo.addon.actualizado.v1",
      (p) => p["addonCode"] === addonCode && (p["price"] as { amount: string }).amount === "40.00" && p["billing"] === "unico",
    );
    expect(written).toHaveLength(1);
    const payload = (written[0]!.envelope as { payload: { effectiveFrom?: string } }).payload;
    expect(Number.isNaN(Date.parse(payload.effectiveFrom ?? ""))).toBe(false);
  });

  it("A1-2 a new price opens a version and closes the previous one; the same price adds none", async () => {
    await request(app.getHttpServer()).put(`/api/v1/addons/${addonCode}`).send({ name: "TEST Visita", price: "45.00", billing: "unico" }).expect(200);
    const first = await versionsOf(addonCode);
    expect(first.versions).toHaveLength(2);
    expect(Number(first.versions[0]!.price).toFixed(2)).toBe("40.00");
    expect(first.versions[0]!.effectiveTo).not.toBeNull();
    expect(Number(first.versions[1]!.price).toFixed(2)).toBe("45.00");
    expect(first.versions[1]!.effectiveTo).toBeNull();
    expect(Number(first.row!.price).toFixed(2)).toBe("45.00");

    const same = await request(app.getHttpServer()).put(`/api/v1/addons/${addonCode}`).send({ name: "TEST Visita", price: "45.00", billing: "unico" }).expect(200);
    expect(same.body.price).toBe("45.00");
    expect((await versionsOf(addonCode)).versions).toHaveLength(2);
  });

  it("A1-3 PUT /plans/:code stores the description; omitted keeps it, null clears it; the event never carries it", async () => {
    const code = `test_d${Date.now().toString(36)}`;
    const body = { type: "internet", name: "TEST Plan descrito", price: "10.00", maxUsers: 0, visitsIncluded: 0, recommended: false, active: false };
    await request(app.getHttpServer()).put(`/api/v1/plans/${code}`).send({ ...body, description: "Prueba" }).expect(200);
    expect((await request(app.getHttpServer()).get(`/api/v1/plans/${code}`).expect(200)).body.description).toBe("Prueba");
    await request(app.getHttpServer()).put(`/api/v1/plans/${code}`).send(body).expect(200);
    expect((await request(app.getHttpServer()).get(`/api/v1/plans/${code}`).expect(200)).body.description).toBe("Prueba");
    await request(app.getHttpServer()).put(`/api/v1/plans/${code}`).send({ ...body, description: null }).expect(200);
    expect((await request(app.getHttpServer()).get(`/api/v1/plans/${code}`).expect(200)).body.description).toBeNull();
    const evts = await rowsOf("catalogo.plan.actualizado.v1", (p) => p["planCode"] === code);
    expect(evts).toHaveLength(3);
    for (const e of evts) expect((e.envelope as { payload: Record<string, unknown> }).payload).not.toHaveProperty("description");
  });

  it("A1-4 PUT /addons/:code refuses effectiveFrom (strict body) and an invalid price or billing", async () => {
    const strict = await request(app.getHttpServer())
      .put(`/api/v1/addons/${addonCode}`)
      .send({ name: "TEST Visita", price: "50.00", billing: "unico", effectiveFrom: "2027-01-01T00:00:00Z" })
      .expect(400);
    expect(strict.headers["content-type"]).toMatch(/application\/problem\+json/);
    await request(app.getHttpServer()).put(`/api/v1/addons/${addonCode}`).send({ name: "TEST Visita", price: "50", billing: "unico" }).expect(400);
    await request(app.getHttpServer()).put(`/api/v1/addons/${addonCode}`).send({ name: "TEST Visita", price: "50.00", billing: "anual" }).expect(400);
    expect((await versionsOf(addonCode)).versions).toHaveLength(2);
  });
});
