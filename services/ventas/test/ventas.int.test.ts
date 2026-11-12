import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { LeadsService } from "../src/application/leads.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Against the dev stack: forms → leads, honeypot, validation, availability read model, booking saga (mesa side simulated), cancel. */
process.env["SERVICE_NAME"] ??= "ventas";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["THROTTLE_LIMIT"] = "1000";
delete process.env["TURNSTILE_SECRET"];
process.env["DATABASE_URL"] ??= "postgresql://ventas:ventas_dev_password@localhost:5432/vijor_ventas";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
let db: Database<typeof schema>;
let leads: LeadsService;
/** Unique per run: the dev database is shared with other suites, the demos and the e2e runs (never "TEST %" globally). */
const NAME = `TEST Ana Pérez ${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const TECH = "0191c0e0-0000-7000-8000-000000000001";

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  leads = app.get(LeadsService);
});

afterAll(async () => {
  try {
    // only this run's leads, and never one a contract or a quote still points to
    const mine = (await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.contactName, NAME))).map((l) => l.id);
    if (mine.length > 0) {
      const held = [
        ...(await db.select({ id: schema.contracts.leadId }).from(schema.contracts).where(inArray(schema.contracts.leadId, mine))),
        ...(await db.select({ id: schema.quotes.leadId }).from(schema.quotes).where(inArray(schema.quotes.leadId, mine))),
      ].map((r) => r.id);
      const free = held.length > 0 ? and(inArray(schema.leads.id, mine), notInArray(schema.leads.id, held)) : inArray(schema.leads.id, mine);
      await db.delete(schema.leads).where(free); // cascades to events + visit requests
    }
  } finally {
    await app.close();
  }
});

/**
 * The outbox subjects of one aggregate (rows whose payload carries the given lead or visit-request id), sorted.
 * Never "the last global row": the test app's own consumers and other suites write to the same outbox.
 */
const subjectsOf = async (ids: { leadId?: string; visitRequestId?: string }) => {
  const conds = [
    ...(ids.leadId ? [sql`${outbox.envelope}->'payload'->>'leadId' = ${ids.leadId}`] : []),
    ...(ids.visitRequestId ? [sql`${outbox.envelope}->'payload'->>'visitRequestId' = ${ids.visitRequestId}`] : []),
  ];
  return (await db.select({ subject: outbox.subject }).from(outbox).where(or(...conds))).map((r) => r.subject).sort();
};

describe("public forms", () => {
  it("turns a plan enquiry into a lead and queues ventas.lead.creado", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/leads")
      .send({ kind: "planes", name: NAME, company: "Pérez y Asociados", phone: "6112-4242", planCode: "negocio", users: 12, consent: true, attribution: { source: "google", medium: "cpc" } })
      .expect(201);
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    const lead = await leads.getLead(res.body.id);
    expect(lead).toMatchObject({ channel: "formulario_planes", need: "soporte", phone: "+50761124242", stage: "nuevo" });
    expect((lead.details as { users: number }).users).toBe(12);
    expect(await subjectsOf({ leadId: res.body.id })).toEqual(["ventas.lead.creado.v1"]);
  });

  it("rejects a form without consent or without any contact, as problem+json", async () => {
    await request(app.getHttpServer()).post("/api/v1/leads").send({ kind: "contacto", name: NAME, phone: "6112-4242", consent: false }).expect(400);
    const res = await request(app.getHttpServer()).post("/api/v1/leads").send({ kind: "contacto", name: NAME, consent: true }).expect(400);
    expect(res.headers["content-type"]).toMatch(/problem\+json/);
    await request(app.getHttpServer()).post("/api/v1/leads").send({ kind: "contacto", name: NAME, phone: "123", consent: true }).expect(400);
  });

  it("answers 201 to a bot that filled the honeypot and stores nothing", async () => {
    const before = await db.$count(schema.leads, eq(schema.leads.contactName, NAME));
    await request(app.getHttpServer()).post("/api/v1/leads").send({ kind: "contacto", name: NAME, phone: "6112-4242", consent: true, website: "http://spam" }).expect(201);
    expect(await db.$count(schema.leads, eq(schema.leads.contactName, NAME))).toBe(before);
  });
});

describe("free-visit booking", () => {
  const day = new Date(Date.now() + 5 * 24 * 3600 * 1000);
  const slotA = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 13, 0)); // 08:00 Panamá
  const slotB = new Date(slotA.getTime() + 2 * 3600 * 1000);

  it("serves the availability read model published by mesa", async () => {
    await db.transaction((tx) =>
      leads.applySlotsSnapshot(tx, {
        kind: "preventa",
        from: new Date().toISOString(),
        to: new Date(Date.now() + 30 * 86400000).toISOString(),
        generatedAt: new Date().toISOString(),
        slots: [
          { startAt: slotA.toISOString(), durationMin: 120, technicianId: TECH },
          { startAt: slotB.toISOString(), durationMin: 120, technicianId: TECH },
        ],
      }),
    );
    const res = await request(app.getHttpServer()).get("/api/v1/visit-requests/availability").expect(200);
    expect(res.body.timezone).toBe("America/Panama");
    expect(res.body.slots.map((s: { startAt: string }) => s.startAt)).toEqual([slotA.toISOString(), slotB.toISOString()]);
  });

  it("books an offered slot, follows the saga to confirmation and lets the lead cancel with the token", async () => {
    const booking = await request(app.getHttpServer())
      .post("/api/v1/visit-requests")
      .send({ name: NAME, phone: "+507 6112-4242", email: "ana@perez.com.pa", address: "Calle 50, San Francisco", startAt: slotA.toISOString(), need: "combo", consent: true })
      .expect(201);
    expect(booking.body).toMatchObject({ ok: true, status: "solicitada" });
    expect(booking.body.token).toMatch(/^[0-9a-f]{48}$/);
    const { visitRequestId, token } = booking.body as { visitRequestId: string; token: string };
    // exactly one of each for this lead/request (a running mesa may answer the request later with its own events)
    const booked = await subjectsOf({ leadId: booking.body.leadId, visitRequestId });
    expect(booked.filter((s) => s === "ventas.lead.creado.v1")).toHaveLength(1);
    expect(booked.filter((s) => s === "ventas.visita.solicitada.v1")).toHaveLength(1);

    await request(app.getHttpServer()).get(`/api/v1/visit-requests/${visitRequestId}?token=${"f".repeat(48)}`).expect(404);
    const pending = await request(app.getHttpServer()).get(`/api/v1/visit-requests/${visitRequestId}?token=${token}`).expect(200);
    expect(pending.body.status).toBe("solicitada");

    // mesa confirms (its event, applied through the consumer handler)
    await db.transaction((tx) =>
      leads.applyVisitConfirmed(tx, {
        visitId: uuidv7(),
        visitRequestId,
        at: slotA.toISOString(),
        durationMin: 120,
        technicianId: TECH,
        technicianName: "Técnico Vijor",
        address: "Calle 50, San Francisco",
      }),
    );
    const confirmed = await request(app.getHttpServer()).get(`/api/v1/visit-requests/${visitRequestId}?token=${token}`).expect(200);
    expect(confirmed.body).toMatchObject({ status: "confirmada", technicianName: "Técnico Vijor", startAt: slotA.toISOString() });
    const lead = await leads.getLead(booking.body.leadId);
    expect(lead.stage).toBe("visita");
    expect(lead.events.map((e) => e.kind)).toEqual(["creado", "visita_solicitada", "visita_confirmada"]);

    await request(app.getHttpServer()).delete(`/api/v1/visit-requests/${visitRequestId}?token=${token}`).send({ reason: "cambio de planes" }).expect(200);
    expect((await subjectsOf({ visitRequestId })).filter((s) => s === "ventas.visita.cancelada.v1")).toHaveLength(1);
  });

  it("refuses a slot that is not on offer", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/visit-requests")
      .send({ name: NAME, phone: "6112-4242", address: "Calle 50, San Francisco", startAt: new Date(slotA.getTime() + 30 * 60000).toISOString(), consent: true })
      .expect(400);
    expect(res.body.errors[0].path).toBe("startAt");
  });

  it("marks the request rejected when mesa has no slot", async () => {
    const booking = await request(app.getHttpServer())
      .post("/api/v1/visit-requests")
      .send({ name: NAME, phone: "6112-4242", address: "Calle 50, San Francisco", startAt: slotB.toISOString(), consent: true })
      .expect(201);
    await db.transaction((tx) => leads.applyVisitRejected(tx, { visitRequestId: booking.body.visitRequestId, reason: "sin_cupo", nextAvailableAt: slotA.toISOString() }));
    const res = await request(app.getHttpServer()).get(`/api/v1/visit-requests/${booking.body.visitRequestId}?token=${booking.body.token}`).expect(200);
    expect(res.body).toMatchObject({ status: "rechazada", nextAvailableAt: slotA.toISOString() });
  });
});
