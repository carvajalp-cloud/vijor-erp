import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, isNull, like, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { LeadsService } from "../src/application/leads.service.js";
import { PipelineService } from "../src/application/pipeline.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 6 (D29, §5.3, §17.2 ventas): the site's first/last-touch attribution passes through ventas — sanitized,
 * stored in `leads.attribution` (jsonb, no migration) and carried by `ventas.lead.creado.v1`. The running ventas must
 * be stopped (shared database and outbox). Outbox rows are asserted by subject + payload (leadId), never "the last row".
 */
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
const startedAt = new Date();
const NAME = "TEST Atribucion Fase 6";
const TECH = "0191c0e0-0000-7000-8000-0000000000a6";
let slotId: string | undefined;

const firstTouch = {
  source: "google",
  medium: "cpc",
  campaign: "e2e6",
  landingPath: "/",
  clickIdKind: "gclid",
  at: "2026-10-01T09:30:00-05:00",
  referrer: "https://www.google.com/search?q=soporte+ti",
};
const body = {
  source: "facebook",
  medium: "social",
  referrer: "https://l.facebook.com/l.php?u=x#frag",
  landingPath: "/planes",
  clickIdKind: "fbclid",
  at: "2026-11-07T15:00:00Z",
  firstTouch,
};
const expected = {
  source: "facebook",
  medium: "social",
  referrer: "https://l.facebook.com/l.php",
  landingPath: "/planes",
  clickIdKind: "fbclid",
  at: "2026-11-07T15:00:00.000Z",
  firstTouch: {
    source: "google",
    medium: "cpc",
    campaign: "e2e6",
    landingPath: "/",
    clickIdKind: "gclid",
    at: "2026-10-01T14:30:00.000Z",
    referrer: "https://www.google.com/search",
  },
};

type LeadCreadoEnvelope = {
  correlationId: string;
  causationId?: string;
  actor?: { kind: string; id?: string };
  payload: { leadId: string; source: string; attribution?: unknown };
};
const leadCreadoEnvelope = async (leadId: string) => {
  const rows = await db
    .select({ envelope: outbox.envelope })
    .from(outbox)
    .where(and(eq(outbox.subject, "ventas.lead.creado.v1"), sql`${outbox.envelope}->'payload'->>'leadId' = ${leadId}`));
  expect(rows).toHaveLength(1);
  return rows[0]!.envelope as LeadCreadoEnvelope;
};
const leadCreado = async (leadId: string) => (await leadCreadoEnvelope(leadId)).payload;
/** A Panamá mobile nobody else uses (no open lead may match it). */
const uniqueMobile = () => `+5076${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  leads = app.get(LeadsService);
});

afterAll(async () => {
  try {
    if (slotId) await db.delete(schema.slotRm).where(eq(schema.slotRm.id, slotId));
    await db.delete(schema.leads).where(like(schema.leads.contactName, `${NAME}%`)); // cascades to events + visit requests
    // nobody else consumes this run's rows: mark them published so a restarted ventas does not relay test events
    await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, startedAt)));
  } finally {
    await app.close();
  }
});

describe("attribution pass-through (D29)", () => {
  it("POST /leads with firstTouch → sanitized in the stored lead and in the lead.creado outbox payload", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/leads")
      .send({ kind: "contacto", name: `${NAME} form`, phone: "6112-4242", consent: true, attribution: body })
      .expect(201);
    const lead = await leads.getLead(res.body.id);
    expect(lead.attribution).toEqual(expected);
    expect((await leadCreado(res.body.id)).attribution).toEqual(expected);
  });

  it("POST /visit-requests with firstTouch → stored and carried the same way", async () => {
    // a slot of our own, far from the ones other suites publish; removed in afterAll
    const day = new Date(Date.now() + 9 * 24 * 3600 * 1000);
    const startAt = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 22, 17)); // odd minute: unique
    const [slot] = await db
      .insert(schema.slotRm)
      .values({ startAt, durationMin: 120, technicianId: TECH, snapshotAt: new Date(0) })
      .onConflictDoNothing()
      .returning({ id: schema.slotRm.id });
    slotId = slot?.id;
    const res = await request(app.getHttpServer())
      .post("/api/v1/visit-requests")
      .send({ name: `${NAME} visita`, phone: "+507 6112-4242", address: "Calle 50, San Francisco", startAt: startAt.toISOString(), consent: true, attribution: body })
      .expect(201);
    expect(res.body).toMatchObject({ ok: true, status: "solicitada" });
    const lead = await leads.getLead(res.body.leadId);
    expect(lead.attribution).toEqual(expected);
    expect((await leadCreado(res.body.leadId)).attribution).toEqual(expected);
  });

  it("a Phase-1 body behaves as before (flat fields only, nothing added)", async () => {
    const phase1 = { source: "google", medium: "cpc", landingPath: "/contacto" };
    const res = await request(app.getHttpServer())
      .post("/api/v1/leads")
      .send({ kind: "planes", name: `${NAME} fase 1`, email: "ana@ejemplo.com.pa", consent: true, attribution: { ...phase1, unknown: "dropped" } })
      .expect(201);
    expect((await leads.getLead(res.body.id)).attribution).toEqual(phase1);
    expect((await leadCreado(res.body.id)).attribution).toEqual(phase1);

    const none = await request(app.getHttpServer()).post("/api/v1/leads").send({ kind: "contacto", name: `${NAME} sin origen`, phone: "6112-4242", consent: true }).expect(201);
    expect((await leads.getLead(none.body.id)).attribution).toBeNull();
    expect(await leadCreado(none.body.id)).not.toHaveProperty("attribution");
  });

  it("a malformed attribution is a 400 (the site never sends it), unknown nested keys are stripped", async () => {
    await request(app.getHttpServer())
      .post("/api/v1/leads")
      .send({ kind: "contacto", name: `${NAME} malo`, phone: "6112-4242", consent: true, attribution: { clickIdKind: "otro" } })
      .expect(400);
    await request(app.getHttpServer())
      .post("/api/v1/leads")
      .send({ kind: "contacto", name: `${NAME} malo`, phone: "6112-4242", consent: true, attribution: { at: "ayer" } })
      .expect(400);
    const res = await request(app.getHttpServer())
      .post("/api/v1/leads")
      .send({ kind: "contacto", name: `${NAME} anidado`, phone: "6112-4242", consent: true, attribution: { firstTouch: { source: "bing", firstTouch: { source: "x" }, gclid: "abc" } } })
      .expect(201);
    expect((await leads.getLead(res.body.id)).attribution).toEqual({ firstTouch: { source: "bing" } });
  });
});

describe("lead.creado envelope actor (D16/M2: mercadeo's initiatedByContact)", () => {
  it("a lead created from an inbound WhatsApp carries actor system (and the causing correlation when given)", async () => {
    const pipeline = app.get(PipelineService);
    const base = { conversationId: uuidv7(), text: "Hola, quiero información", receivedAt: new Date().toISOString() };

    const phoneA = uniqueMobile();
    await db.transaction((tx) => pipeline.applyWhatsappInbound(tx, { ...base, messageId: `wamid.TEST.${uuidv7()}`, from: phoneA, profileName: `${NAME} whatsapp` }));
    const [a] = await db.select({ id: schema.leads.id }).from(schema.leads).where(and(eq(schema.leads.phone, phoneA), eq(schema.leads.source, "whatsapp")));
    const envA = await leadCreadoEnvelope(a!.id);
    expect(envA.payload.source).toBe("whatsapp");
    expect(envA.actor).toEqual({ kind: "system" });

    const phoneB = uniqueMobile();
    const meta = { correlationId: uuidv7(), causationId: uuidv7() };
    await db.transaction((tx) =>
      pipeline.applyWhatsappInbound(tx, { ...base, messageId: `wamid.TEST.${uuidv7()}`, from: phoneB, profileName: `${NAME} whatsapp meta` }, meta),
    );
    const [b] = await db.select({ id: schema.leads.id }).from(schema.leads).where(and(eq(schema.leads.phone, phoneB), eq(schema.leads.source, "whatsapp")));
    const envB = await leadCreadoEnvelope(b!.id);
    expect(envB.actor).toEqual({ kind: "system" });
    expect(envB.correlationId).toBe(meta.correlationId);
    expect(envB.causationId).toBe(meta.causationId);
  });

  it("a web-form lead carries no user actor (source web is enough)", async () => {
    const res = await request(app.getHttpServer()).post("/api/v1/leads").send({ kind: "contacto", name: `${NAME} actor web`, phone: "6112-4242", consent: true }).expect(201);
    const env = await leadCreadoEnvelope(res.body.id);
    expect(env.payload.source).toBe("web");
    expect(env.actor?.kind).not.toBe("user");
  });
});
