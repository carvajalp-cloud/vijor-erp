import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { desc, eq, inArray, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgendaService } from "../src/application/agenda.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Against the dev stack: calendar defaults, free slots, reservation, race (second request for the same slot), cancellation, snapshot. */
process.env["SERVICE_NAME"] ??= "mesa";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["DATABASE_URL"] ??= "postgresql://mesa:mesa_dev_password@localhost:5432/vijor_mesa";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
let db: Database<typeof schema>;
let agenda: AgendaService;
const ADDRESS = "TEST calle 50, San Francisco";

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  agenda = app.get(AgendaService);
});

afterAll(async () => {
  const visits = await db.select({ id: schema.visits.id, slotId: schema.visits.slotId }).from(schema.visits).where(like(schema.visits.address, "TEST %"));
  if (visits.length > 0) {
    await db.delete(schema.visits).where(inArray(schema.visits.id, visits.map((v) => v.id)));
    const slotIds = visits.map((v) => v.slotId).filter((id): id is string => id !== null);
    if (slotIds.length > 0) await db.delete(schema.techSlots).where(inArray(schema.techSlots.id, slotIds));
  }
  await db.delete(schema.techSlots).where(eq(schema.techSlots.note, "TEST block"));
  await app.close();
});

describe("agenda", () => {
  it("has the brief's calendar, the Panamá holidays and one technician without running the seed", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/calendar").expect(200);
    expect(res.body.config.visitStarts).toEqual(["08:00", "10:00", "13:00", "15:00"]);
    expect(res.body.holidays.some((h: { day: string }) => h.day === "2026-11-03")).toBe(true);
    const techs = await request(app.getHttpServer()).get("/api/v1/technicians").expect(200);
    expect(techs.body.length).toBeGreaterThanOrEqual(1);
  });

  it("offers free slots at least 20 h ahead, on business days only", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/agenda/slots").expect(200);
    expect(res.body.slots.length).toBeGreaterThan(10);
    expect(new Date(res.body.slots[0]).getTime()).toBeGreaterThan(Date.now() + 19 * 3600 * 1000);
    expect(res.body.durationMin).toBe(120);
  });

  it("reserves a slot, refuses the same slot for a second request, frees it on cancellation and republishes the snapshot", async () => {
    const free = await db.transaction((tx) => agenda.listFree(tx));
    const wantedAt = free.slots[free.slots.length - 1]!; // the last slot: least likely to collide with real bookings
    const reqA = uuidv7();
    const reqB = uuidv7();

    const a = await db.transaction((tx) => agenda.reserve(tx, { visitRequestId: reqA, leadId: uuidv7(), kind: "preventa", wantedAt, address: ADDRESS, durationMin: 120 }));
    expect(a.ok).toBe(true);
    if (a.ok) expect(a.startAt.getTime()).toBe(wantedAt.getTime());

    const b = await db.transaction((tx) => agenda.reserve(tx, { visitRequestId: reqB, leadId: uuidv7(), kind: "preventa", wantedAt, address: ADDRESS, durationMin: 120 }));
    expect(b.ok).toBe(false);
    if (!b.ok) {
      expect(b.reason).toBe("sin_cupo");
      expect(b.nextAvailableAt?.getTime()).not.toBe(wantedAt.getTime());
    }

    const recent = await db.select().from(outbox).orderBy(desc(outbox.occurredAt)).limit(6);
    const subjects = recent.map((r) => r.subject);
    expect(subjects).toContain("mesa.visita.confirmada.v1");
    expect(subjects).toContain("mesa.visita.rechazada.v1");
    expect(subjects).toContain("mesa.agenda.cupos.v1");
    const snapshot = recent.find((r) => r.subject === "mesa.agenda.cupos.v1")!.envelope as { payload: { slots: { startAt: string }[] } };
    expect(snapshot.payload.slots.some((s) => new Date(s.startAt).getTime() === wantedAt.getTime())).toBe(false);

    const cancelled = await db.transaction((tx) => agenda.cancelByRequest(tx, reqA, "cambio de planes"));
    expect(cancelled).toBe(true);
    const again = await db.transaction((tx) => agenda.listFree(tx));
    expect(again.slots.some((s) => s.getTime() === wantedAt.getTime())).toBe(true);
  });

  it("blocks a range for the technician and unblocks it", async () => {
    const free = await db.transaction((tx) => agenda.listFree(tx));
    const target = free.slots[free.slots.length - 2]!;
    const res = await request(app.getHttpServer())
      .post("/api/v1/agenda/blocks")
      .send({ from: target.toISOString(), to: new Date(target.getTime() + 1).toISOString(), note: "TEST block" })
      .expect(201);
    expect(res.body.blocked).toBe(1);
    const after = await db.transaction((tx) => agenda.listFree(tx));
    expect(after.slots.some((s) => s.getTime() === target.getTime())).toBe(false);
    const rows = await db.select({ id: schema.techSlots.id }).from(schema.techSlots).where(eq(schema.techSlots.note, "TEST block"));
    await request(app.getHttpServer()).post("/api/v1/agenda/unblock").send({ ids: rows.map((r) => r.id) }).expect(201);
  });
});
